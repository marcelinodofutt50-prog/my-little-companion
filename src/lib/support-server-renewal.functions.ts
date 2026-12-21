import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Renovação da mensalidade do servidor pelo SUPORTE (função de mod).
 *
 * Mesma regra do botão "Renovar servidor" do admin, mas liberada para a equipe
 * (assertStaff) e feita dentro da conversa. Não reimplementa a renovação:
 * reaproveita applyServerRenewalCode, que respeita vitalício (não encurta a
 * validade), concilia a data já existente no painel e usa yaarsaExtend.
 */

/** Lista as licenças do cliente que podem ter a mensalidade de servidor renovada. */
export const staffListRenewableLicenses = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) => z.object({ userId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { assertStaff } = await import("@/lib/admin-helpers.server");
    await assertStaff(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { isRenewable } = await import("./server-renewal");

    const { data: rows } = await supabaseAdmin
      .from("licenses")
      .select(
        "id, plan_slug, yaarsa_email, panel, expires_at, server_paid_until, is_trial, disabled_at, revoked, suspended_at",
      )
      .eq("user_id", data.userId)
      .order("created_at", { ascending: false });

    const licenses = (rows ?? [])
      .filter((l: any) => isRenewable(l))
      .map((l: any) => ({
        id: l.id,
        plan_slug: l.plan_slug,
        yaarsa_email: l.yaarsa_email,
        panel: l.panel,
        expires_at: l.expires_at,
        server_paid_until: l.server_paid_until,
        revoked: !!l.revoked,
        suspended: !!l.suspended_at,
      }));

    return { licenses };
  });

/** Adianta a mensalidade do servidor da licença escolhida até o próximo dia 20. */
export const staffRenewClientServer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) =>
    z
      .object({
        userId: z.string().uuid(),
        licenseId: z.string().uuid(),
        postToThreadId: z.string().uuid().optional(),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { assertStaff } = await import("@/lib/admin-helpers.server");
    await assertStaff(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // A licença precisa ser DESTE cliente — o suporte não renova à toa licença de terceiro.
    const { data: lic } = await supabaseAdmin
      .from("licenses")
      .select("*")
      .eq("id", data.licenseId)
      .eq("user_id", data.userId)
      .maybeSingle();
    if (!lic) throw new Error("Licença não encontrada para este cliente.");
    if ((lic as any).is_trial) {
      throw new Error("Teste grátis não tem mensalidade de servidor.");
    }
    if ((lic as any).disabled_at) {
      throw new Error("Essa licença está desativada e não pode ser renovada por aqui.");
    }

    // Caminho canônico: respeita vitalício, concilia o painel e usa yaarsaExtend.
    const { applyServerRenewalCode } = await import("./redeem.server");
    const out = await applyServerRenewalCode(lic);

    // Deixa o registro na conversa, pra equipe e cliente verem o que foi feito.
    if (data.postToThreadId) {
      const paidUntil = out.expires_at ? new Date(out.expires_at) : null;
      const quando = paidUntil ? paidUntil.toLocaleDateString("pt-BR") : "o próximo dia 20";
      await context.supabase
        .from("support_messages")
        .insert({
          thread_id: data.postToThreadId,
          sender_id: context.userId,
          is_admin: true,
          is_system: true,
          body: `// mensalidade do servidor renovada pela equipe — servidor liberado até ${quando}`,
        })
        .then(
          () => {},
          () => {},
        );
    }

    return { ok: true, expires_at: out.expires_at, message: out.message };
  });

/**
 * Verificação (só leitura) de que a licença está de fato ativa no painel.
 *
 * Relê a conta no Yaarsa e compara com o banco, sem alterar nada. Serve pra
 * confirmar, depois de renovar/reativar, que o acesso vale no BTmob — e pra
 * flagrar os casos em que o site diz "liberado" mas o painel não bateu.
 */
export type PanelVerification = {
  verdict: "active" | "expired_on_panel" | "not_found" | "unreadable";
  message: string;
  known: boolean;
  panelDate: string | null; // YYYY-MM-DD lido do painel
  suspended: boolean;
  server_paid_until: string | null;
  panel: string | null;
};

export const staffVerifyLicensePanel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) =>
    z.object({ userId: z.string().uuid(), licenseId: z.string().uuid() }).parse(i),
  )
  .handler(async ({ data, context }): Promise<PanelVerification> => {
    const { assertStaff } = await import("@/lib/admin-helpers.server");
    await assertStaff(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: lic } = await supabaseAdmin
      .from("licenses")
      .select("id, yaarsa_email, panel, server_ip, server_paid_until, suspended_at, is_trial")
      .eq("id", data.licenseId)
      .eq("user_id", data.userId)
      .maybeSingle();
    if (!lic) throw new Error("Licença não encontrada para este cliente.");

    const api = await import("./yaarsa.server");
    await api.refreshPanelOverrides();
    const panel =
      ((lic as any).server_ip ? api.panelForHost((lic as any).server_ip) : null) ??
      (lic as any).panel ??
      "v457";

    const suspended = !!(lic as any).suspended_at;
    const base = {
      known: false,
      panelDate: null as string | null,
      suspended,
      server_paid_until: (lic as any).server_paid_until ?? null,
      panel,
    };

    let acc: { known: boolean; expireDate: string | null };
    try {
      acc = await api.yaarsaReadAccount((lic as any).yaarsa_email, panel);
    } catch {
      return { ...base, verdict: "unreadable", message: "Não foi possível ler o painel agora. Tente de novo em instantes." };
    }

    if (!acc.known) {
      // known:false NÃO prova que a conta não existe — a leitura pode ter
      // falhado (painel sem leitura, erro transitório, formato diferente).
      // Numa licença pausada a ausência é esperada (conta removida na pausa);
      // fora da pausa, reportamos "não confirmado" em vez de "não existe —
      // recrie", para nunca mandar recriar uma conta que está funcionando.
      return {
        ...base,
        verdict: suspended ? "not_found" : "unreadable",
        message: suspended
          ? "A licença está pausada — a conta fica fora do painel até ser reativada. Use Reativar login."
          : "Não consegui confirmar a conta no painel agora (a leitura falhou). O login pode estar funcionando normalmente. Se o cliente disser que não entra no BTmob, use Recriar login; senão, ignore.",
      };
    }

    const panelDate = acc.expireDate;
    const panelMs = panelDate ? Date.parse(`${panelDate}T23:59:59-03:00`) : NaN;
    const future = Number.isFinite(panelMs) && panelMs > Date.now();
    if (!future) {
      return {
        ...base,
        known: true,
        panelDate,
        verdict: "expired_on_panel",
        message: `Painel vencido em ${panelDate ?? "data ilegível"} — o servidor não está pago. Renove.`,
      };
    }

    return {
      ...base,
      known: true,
      panelDate,
      verdict: "active",
      message: `Verificado: conta ativa no painel até ${new Date(panelMs).toLocaleDateString("pt-BR")}.`,
    };
  });
