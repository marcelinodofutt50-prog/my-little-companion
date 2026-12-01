/**
 * Antifraude do teste grátis (somente servidor).
 * Regra: o trial é por PESSOA, não por conta. Se a mesma conexão/aparelho já
 * usou um teste com outro usuário, bloqueia — a menos que o admin tenha
 * liberado essa conexão na allowlist.
 */
import { clientIp, clientUserAgent, hashIp, isAllowlisted, maskEmail } from "./antifraud.server";

export type TrialGuard = {
  allowed: boolean;
  reason?: string;
  ipHash: string | null;
  userAgent: string | null;
};

export async function logBlock(input: {
  userId: string;
  ipHash: string | null;
  email?: string | null;
  reason: string;
}) {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("trial_blocks").insert({
      user_id: input.userId,
      ip_hash: input.ipHash,
      email_masked: maskEmail(input.email ?? undefined),
      reason: input.reason,
    });
    // Registro com IP real para a página "Tentativas de golpe" (só admin lê).
    await supabaseAdmin.from("security_attempts" as any).insert({
      kind: "trial_block",
      user_id: input.userId,
      email: input.email ?? null,
      ip: clientIp() ?? null,
      user_agent: clientUserAgent() ?? null,
      details: { motivo: input.reason },
    });
  } catch (e) {
    console.error("[trial-guard] Failed to log block:", e);
  }
}


export async function evaluateTrial(input: {
  userId: string;
  email?: string | null;
}): Promise<TrialGuard> {
  const ip = clientIp();
  const userAgent = clientUserAgent();
  let ipHash: string | null = null;

  try {
    if (ip) ipHash = await hashIp(ip);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Carrega o e-mail do perfil (usado nos logs de bloqueio).
    // NOTA: a trava de "conta criada nas últimas 24h" foi REMOVIDA — contas
    // existentes (ex.: cliente de 22 dias que nunca usou o teste) também podem
    // resgatar. O abuso continua barrado por "1 teste por conta" (abaixo) e
    // pelo motor antifraude (aparelho/IP/e-mail canônico, Camada 2).
    const { data: profile } = await supabaseAdmin
      .from("profiles")
      .select("email")
      .eq("id", input.userId)
      .maybeSingle();
    const email = profile?.email ?? input.email ?? null;

    const { data: previousTrial, error: previousTrialError } = await supabaseAdmin
      .from("trials")
      .select("user_id")
      .eq("user_id", input.userId)
      .maybeSingle();
    if (previousTrialError) throw previousTrialError;
    if (previousTrial) {
      const reason = "Esta conta já utilizou o teste grátis.";
      await logBlock({ userId: input.userId, ipHash, email, reason });
      return { allowed: false, reason, ipHash, userAgent };
    }

    // 2) Já comprou alguma vez? Então não é "novo usuário" — sem teste.
    const { count: paidOrders, error: paidOrdersError } = await supabaseAdmin
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("user_id", input.userId)
      .eq("status", "paid");
    if (paidOrdersError) throw paidOrdersError;
    if ((paidOrders ?? 0) > 0) {
      const reason = "Conta já possui compras — o teste é apenas para novos usuários.";
      await logBlock({ userId: input.userId, ipHash, email, reason });
      return { allowed: false, reason, ipHash, userAgent };
    }

    if (!ipHash) {
      return {
        allowed: false,
        reason: "Não foi possível validar sua conexão. Desative VPN/proxy e tente novamente.",
        ipHash,
        userAgent,
      };
    }

    if (await isAllowlisted(ipHash)) return { allowed: true, ipHash, userAgent };

    // A partir daqui as pistas são só de REDE. IP não identifica pessoa
    // (operadora móvel, faculdade, escritório compartilham o mesmo IP), então
    // aqui nada bloqueia sozinho: os sinais viram pontuação no motor
    // multicamadas (fraud-engine.server), que cruza rede + aparelho + e-mail.
    // Isso evita barrar cliente real e ainda pega quem cria conta em série.
    return { allowed: true, ipHash, userAgent };
  } catch (err: any) {
    console.error("[trial-guard] Critical error in evaluateTrial:", err);
    return {
      allowed: false,
      reason: "A validação antifraude está temporariamente indisponível. Tente novamente em alguns minutos.",
      ipHash,
      userAgent,
    };
  }

}
