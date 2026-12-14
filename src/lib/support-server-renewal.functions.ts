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
