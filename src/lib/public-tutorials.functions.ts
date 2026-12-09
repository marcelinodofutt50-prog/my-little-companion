import { safeSearch } from "@/lib/safe-search";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { filterPublicTutorials, isTutorialPublic } from "@/lib/tutorial-access.server";

export const listPublicTutorials = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({
    // Um page absurdo (bot sondando overflow, ex. 1e9) viraria um offset gigante
    // que o PostgREST rejeita com 416. Limitamos e, se vier inválido, cai em 1.
    page: z.number().int().min(1).max(100000).catch(1),
    limit: z.number().int().min(1).max(100).default(12),
    category: z.string().optional(),
    difficulty: z.string().optional(),
    search: z.string().optional(),
    orderBy: z.enum(["created_at", "title"]).default("created_at"),
    orderDir: z.enum(["asc", "desc"]).default("desc")
  }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    
    // Auto-repair schema if needed
    try {
      console.log("[public-tutorials] Pre-flight schema check...");
      await supabaseAdmin.rpc("force_refresh_schema_permissions");
    } catch (e) {
      console.warn("[public-tutorials] Pre-fetch schema refresh skipped:", e);
    }

    let query = supabaseAdmin
      .from("tutorials")
      .select("*", { count: "exact" })
      .eq("is_active", true);

    if (data.category && data.category !== "Tudo") {
      query = query.eq("category", data.category);
    }
    
    if (data.search) {
      { const s = safeSearch(data.search); if (s) query = query.or(`title.ilike.%${s}%,description.ilike.%${s}%`); }
    }

    const from = (data.page - 1) * data.limit;
    const to = from + data.limit - 1;

    query = query
      .order(data.orderBy, { ascending: data.orderDir === "asc" })
      .range(from, to);

    const { data: tutorials, error, count, status, statusText } = await query;

    if (error) {
      // 416 (PGRST103) = offset além do fim da lista: página inexistente ou
      // número de página inválido. Não é falha — devolvemos página vazia com a
      // contagem real, sem poluir os logs de erro.
      if (error.code === "PGRST103") {
        let countQuery = supabaseAdmin
          .from("tutorials")
          .select("*", { count: "exact", head: true })
          .eq("is_active", true);
        if (data.category && data.category !== "Tudo") {
          countQuery = countQuery.eq("category", data.category);
        }
        if (data.search) {
          const s = safeSearch(data.search);
          if (s) countQuery = countQuery.or(`title.ilike.%${s}%,description.ilike.%${s}%`);
        }
        const { count: total } = await countQuery;
        return { items: [], total: total ?? 0, page: data.page, limit: data.limit };
      }

      console.error(`[public-tutorials] List FAILED! Status: ${status} (${statusText})`, {
        code: error.code,
        message: error.message,
        details: error.details
      });
      
      const isSchemaError = error.message?.includes("schema cache") || 
                           error.message?.includes("does not exist") ||
                           error.code === 'PGRST108';
                           
      if (isSchemaError) {
        console.warn("[public-tutorials] Schema cache issue detected. Attempting recovery...");
        try {
          await supabaseAdmin.rpc("force_refresh_schema_permissions");
          await new Promise(r => setTimeout(r, 1000));
          const { data: retryData, error: retryError, count: retryCount } = await query;
          if (!retryError) {
            const items = filterPublicTutorials(retryData ?? []);
            return {
              items,
              total: retryCount ?? items.length,
              page: data.page,
              limit: data.limit
            };
          }
        } catch (repairErr) {
          console.error("[public-tutorials] Recovery failed:", repairErr);
        }
      }
      
      throw new Error(`Erro ao listar tutoriais: ${error.message} (${error.code})`);
    }

    const items = filterPublicTutorials(tutorials ?? []);
    return {
      items,
      total: count ?? items.length,
      page: data.page,
      limit: data.limit
    };
  });

export const getPublicTutorialById = createServerFn({ method: "GET" })
  .validator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    
    const { data: tutorial, error } = await supabaseAdmin
      .from("tutorials")
      .select("*")
      .eq("id", data.id)
      .eq("is_active", true)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!tutorial) throw new Error("Tutorial não encontrado");
    // Tutorial restrito a planos não é acessível por link público/anônimo.
    if (!isTutorialPublic(tutorial)) throw new Error("Tutorial não encontrado");

    return tutorial;
  });

/**
 * Assina uma mídia do bucket privado `tutorials` para reprodução pelo cliente.
 * O browser não consegue assinar (policies de storage.objects), por isso o
 * service role faz isso aqui — validando que o caminho pertence a um tutorial ativo.
 */
export const signTutorialMedia = createServerFn({ method: "POST" })
  .validator((input: unknown) => z.object({ path: z.string().trim().min(1).max(500) }).parse(input))
  .handler(async ({ data }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const path = data.path.replace(/^\/+/, "");
    // Só caminhos simples (sem "..", vírgulas ou parênteses que alterariam o filtro).
    if (!/^[A-Za-z0-9._\-\/]+$/.test(path) || path.includes("..")) {
      return { url: null as string | null };
    }

    const { data: rows } = await supabaseAdmin
      .from("tutorials")
      .select("video_url, image_url, allowed_plans")
      .eq("is_active", true)
      .limit(500);
    // O arquivo precisa ser EXATAMENTE a mídia de um tutorial ativo.
    const matches = (u: string | null) =>
      !!u && (u === path || u.endsWith("/" + path) || u.split("?")[0].endsWith("/" + path));
    const owner = (rows ?? []).find((r: any) => matches(r.video_url) || matches(r.image_url));

    if (!owner) return { url: null as string | null };

    // Gating: mídia de tutorial restrito a planos só é assinada para quem tem direito.
    if (!isTutorialPublic(owner)) {
      const { optionalUserId, canAccessTutorial } = await import("@/lib/tutorial-access.server");
      const uid = await optionalUserId();
      if (!(await canAccessTutorial(owner, uid))) return { url: null as string | null };
    }

    const { createDownload } = await import("@/lib/storage-gateway.server");
    try {
      const url = await createDownload("tutorials", path, 60 * 60 * 4);
      return { url: url as string | null };
    } catch (e: any) {
      console.error("[public-tutorials] Falha ao assinar mídia:", { path, message: e?.message });
      return { url: null as string | null };
    }
  });
