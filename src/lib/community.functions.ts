import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * SHADOW NEXUS v2.0
 * Leitura sem embed do PostgREST (community_messages.user_id possui 2 FKs:
 * auth.users e profiles -> o hint "profiles!user_id" era ambíguo e derrubava
 * o chat inteiro, deixando a Central da Comunidade "sincronizando" para sempre).
 * Agora buscamos mensagens e perfis em duas queries e juntamos em memória.
 */
export const getCommunityMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: rows, error } = await supabaseAdmin
      .from("community_messages")
      .select("id, content, created_at, user_id")
      .order("created_at", { ascending: false })
      .limit(60);

    if (error) {
      console.error("[Nexus] Falha ao carregar mensagens:", error.message);
      return { messages: [], online: 0, error: error.message };
    }

    const list = rows || [];
    const ids = Array.from(new Set(list.map((m) => m.user_id)));

    let profileMap = new Map<string, any>();
    if (ids.length) {
      const { data: profiles } = await supabaseAdmin
        .from("profiles")
        .select("id, display_name, full_name, email, metadata, vip_tier")
        .in("id", ids);
      profileMap = new Map((profiles || []).map((p: any) => [p.id, p]));
    }

    // "Online": autores distintos nos últimos 15 minutos
    const cutoff = Date.now() - 15 * 60 * 1000;
    const online = new Set(
      list.filter((m) => new Date(m.created_at).getTime() > cutoff).map((m) => m.user_id),
    ).size;

    // Staff (admin/moderador/suporte) pode apagar qualquer mensagem para moderar.
    const { resolveRoles } = await import("@/lib/roles.server");
    const { isStaff } = await resolveRoles(context);

    const messages = list.map((m) => {
      const p = profileMap.get(m.user_id) || {};
      const meta = (p.metadata as any) || {};
      const anonymous = !!meta.is_anonymous;
      const isMine = m.user_id === userId;
      return {
        id: m.id,
        content: m.content,
        created_at: m.created_at,
        isMine,
        canDelete: isMine || isStaff,
        anonymous,
        author: anonymous
          ? "Agente Anônimo"
          : meta.nickname || p.display_name || p.full_name || p.email?.split("@")[0] || "Membro",
        avatar: anonymous ? null : meta.avatar_url || null,
        vip: anonymous ? "none" : p.vip_tier || "none",
      };
    });

    return { messages, online, error: null };
  });

export const sendCommunityMessage = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ content: z.string().trim().min(1).max(500) }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { requireNotBanned } = await import("./ban-engine.server");
    await requireNotBanned(userId, "A Comunidade");

    // Mute temporário após 2 infrações nas últimas 24h; 5 infrações = banimento.
    const db = supabaseAdmin as any;
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const { count: strikes } = await db
      .from("community_strikes")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .gte("created_at", dayAgo);
    if ((strikes ?? 0) >= 2) {
      throw new Error("Você está silenciado na Comunidade por 24h por violar as regras (venda/contato externo).");
    }

    const { checkCommunityContent } = await import("./ban-rules");
    const verdict = checkCommunityContent(data.content);
    if (!verdict.ok) {
      await db.from("community_strikes").insert({ user_id: userId, reason: verdict.reason, content: data.content.slice(0, 500) });
      const { count: total } = await db
        .from("community_strikes")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId);
      if ((total ?? 0) >= 5) {
        await db.from("account_bans").upsert(
          { user_id: userId, reason: "Reincidência na Comunidade (venda/contato externo)", source: "auto", price_multiplier: 1.5 },
          { onConflict: "user_id", ignoreDuplicates: true },
        );
      }
      throw new Error(
        `Mensagem bloqueada (${verdict.reason}). É proibido vender acesso, divulgar preços, contatos externos ou links na Comunidade. Reincidência gera silêncio e banimento.`,
      );
    }


    // Anti-flood atômico: máx. 5 mensagens por minuto, com trava de transação
    // no banco para que envios simultâneos não furem o limite.
    const { error } = await context.supabase.rpc("community_send_guarded", { _content: data.content });

    if (error) {
      if (String(error.message).includes("rate_limited")) {
        throw new Error("Muitas transmissões seguidas. Aguarde alguns segundos.");
      }
      throw new Error("Erro ao enviar mensagem: " + error.message);
    }
    return { ok: true };
  });

export const deleteCommunityMessage = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Staff (admin, moderador ou suporte) apaga qualquer mensagem para moderar a
    // comunidade; o cliente comum só apaga a própria.
    const { resolveRoles } = await import("@/lib/roles.server");
    const { isStaff } = await resolveRoles(context);
    let del = supabaseAdmin.from("community_messages").delete().eq("id", data.id);
    if (!isStaff) del = del.eq("user_id", userId);
    const { error } = await del;
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const getCommunityGoals = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("community_goals")
      .select("*")
      .order("target_members", { ascending: true });
    return data || [];
  });
