import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertStaff } from "@/lib/admin-helpers.server";

/**
 * Contagens operacionais para o Painel do Moderador.
 *
 * Só números que o Moderador PODE ver — clientes, licenças, trials e fila de
 * APK. NUNCA financeiro/saldo/receita (isso fica no adminStats, só admin).
 * Liberado para qualquer staff (assertStaff); o Suporte usa a Central da Equipe
 * e o Admin tem a própria Visão Geral, mas ambos podem ler estes contadores.
 */
export const moderatorCounts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertStaff(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const nowIso = new Date().toISOString();

    const [clientes, licencasAtivas, trials, apkFila] = await Promise.all([
      supabaseAdmin.from("profiles").select("id", { count: "exact", head: true }),
      supabaseAdmin
        .from("licenses")
        .select("id", { count: "exact", head: true })
        .eq("revoked", false),
      supabaseAdmin
        .from("licenses")
        .select("id", { count: "exact", head: true })
        .eq("is_trial", true)
        .eq("revoked", false)
        .is("disabled_at", null)
        .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
      supabaseAdmin
        .from("apk_jobs")
        .select("id", { count: "exact", head: true })
        .in("status", ["pending", "processing", "queued"]),
    ] as any);

    return {
      clientes: clientes.count ?? 0,
      licencasAtivas: licencasAtivas.count ?? 0,
      trialsAtivos: trials.count ?? 0,
      apkFila: apkFila.count ?? 0,
    };
  });
