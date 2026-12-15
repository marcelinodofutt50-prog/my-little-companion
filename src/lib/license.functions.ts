import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { trackSchemaFailure } from "./tutorials.functions";
import { isPasswordValid, passwordError } from "./password-policy";


// Yaarsa expire_date format: YYYY-MM-DD. To block a login immediately we set
// expire_date to yesterday; the PHP checker treats past dates as expired.
function yesterdayYMD(): string {
  const d = new Date(); d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}

// Trusted writes on `licenses` and `trials` go through supabaseAdmin.
// Identity is already validated by requireSupabaseAuth, and every write below
// scopes with an explicit `.eq("user_id", userId)` filter, so admin bypass
// never lets one user touch another user's rows.

/**
 * PAUSAR o login (cliente): escolhe o dia de retorno (até 30 dias), 1x por mês.
 * Os dias da licença e a taxa do servidor ficam congelados até voltar.
 */
export const suspendMyLicense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) =>
    z.object({ licenseId: z.string().uuid(), resumeOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic, error } = await supabase
      .from("licenses").select("*").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (error) {
      if (error.code === 'PGRST108' || error.message?.includes('schema cache')) {
        await trackSchemaFailure(error, "suspendMyLicense", false, { stage: "initial_fetch" }, userId);
      }
      throw new Error("A conexão com o banco falhou. Verifique sua internet e tente novamente.");
    }
    const { canPauseLicense, validateResumeDay, pausedThisMonth, spMidnight } = await import("./license-pause-rules");
    const gate = canPauseLicense(lic as any);
    if (!gate.ok) throw new Error(gate.message);
    if (!lic) throw new Error("Licença não encontrada");
    const day = validateResumeDay(data.resumeOn);
    if (!day.ok) throw new Error(day.message);
    if (pausedThisMonth((lic as any).last_pause_started_at)) {
      throw new Error("Você já pausou esta licença este mês. Poderá pausar de novo no mês que vem.");
    }
    const { pauseLicenseCore } = await import("./license-pause.server");
    return pauseLicenseCore(lic, { by: "user", pauseUntil: spMidnight(data.resumeOn), actorId: userId });
  });

/** DESPAUSAR antes da data (cliente). */
export const reactivateMyLicense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => z.object({ licenseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic, error } = await supabase
      .from("licenses").select("*").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (error) throw new Error("A conexão com o banco falhou. Verifique sua internet e tente novamente.");
    const { canResumeLicense } = await import("./license-pause-rules");
    const gate = canResumeLicense(lic as any);
    if (!gate.ok) throw new Error(gate.message);
    const { resumeLicenseCore } = await import("./license-pause.server");
    return resumeLicenseCore(lic, { by: "user", actorId: userId });
  });

/** Equipe: pausar o login de qualquer cliente (sem limite mensal, até 30 dias). */
export const staffPauseLicense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) =>
    z.object({ licenseId: z.string().uuid(), resumeOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const { assertStaff } = await import("./admin-helpers.server");
    await assertStaff(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: lic } = await supabaseAdmin.from("licenses").select("*").eq("id", data.licenseId).maybeSingle();
    const { canPauseLicense, validateResumeDay, spMidnight } = await import("./license-pause-rules");
    const gate = canPauseLicense(lic as any);
    if (!gate.ok) throw new Error(gate.message);
    const day = validateResumeDay(data.resumeOn);
    if (!day.ok) throw new Error(day.message);
    const { pauseLicenseCore } = await import("./license-pause.server");
    return pauseLicenseCore(lic, { by: "staff", pauseUntil: spMidnight(data.resumeOn), actorId: context.userId });
  });

/** Equipe: despausar o login de qualquer cliente. */
export const staffResumeLicense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => z.object({ licenseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { assertStaff } = await import("./admin-helpers.server");
    await assertStaff(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: lic } = await supabaseAdmin.from("licenses").select("*").eq("id", data.licenseId).maybeSingle();
    const { canResumeLicense } = await import("./license-pause-rules");
    const gate = canResumeLicense(lic as any);
    if (!gate.ok) throw new Error(gate.message);
    const { resumeLicenseCore } = await import("./license-pause.server");
    return resumeLicenseCore(lic, { by: "staff", actorId: context.userId });
  });

export const disableMyLicense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => {
    return z.object({ licenseId: z.string().uuid(), confirm: z.literal(true) }).parse(input);
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic, error } = await supabase
      .from("licenses").select("*").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (error || !lic) throw new Error("Licença não encontrada");
    if (lic.disabled_at) return { ok: true, already: true };

    const { yaarsaRemoveAccount } = await import("./yaarsa.server");
    const yr = await yaarsaRemoveAccount(lic.yaarsa_email, (lic as any).panel ?? "v457");
    if (yr.Fail && !/not.*found|inexist/i.test(yr.Fail)) {
      throw new Error(`Painel: ${yr.Fail}`);
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: upErr } = await supabaseAdmin.from("licenses").update({
      disabled_at: new Date().toISOString(),
      revoked: true,
      suspended_at: null,
      suspended_by: null,
    }).eq("id", lic.id).eq("user_id", userId);
    if (upErr) throw new Error(upErr.message);
    return { ok: true };
  });

export const listMyLicenses = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { decrypt } = await import("./yaarsa.server");
    const { data, error } = await context.supabase
      .from("licenses").select("*").eq("user_id", context.userId).order("created_at", { ascending: false });
    if (error) {
      if (error.code === 'PGRST108' || error.message?.includes('schema cache')) {
        await trackSchemaFailure(error, "listMyLicenses", false, { stage: "initial_fetch" }, context.userId);
        
        // Fallback for listMyLicenses
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: adminData, error: adminError } = await supabaseAdmin
           .from("licenses").select("*").eq("user_id", context.userId).order("created_at", { ascending: false });
           
        if (!adminError) {
          await trackSchemaFailure(error, "listMyLicenses", true, { stage: "retry_success" }, context.userId);
          return (adminData ?? []).map((row) => toClientLicense(row, decrypt));
        }
      }
      throw error;
    }
    return (data ?? []).map((row) => toClientLicense(row, decrypt));
  });

/** Nunca envia a senha cifrada ao navegador; licença revogada/desativada não revela senha. */
function toClientLicense(row: any, decrypt: (v: string) => string) {
  const { yaarsa_password_enc, ...rest } = row ?? {};
  const inactive = !!row?.revoked || !!row?.disabled_at;
  let password = "***";
  if (!inactive && yaarsa_password_enc) {
    try { password = decrypt(yaarsa_password_enc); } catch { password = "***"; }
  }
  return { ...rest, password };
}

/**
 * Marca que o membro confirmou o controle do e-mail (gate "Proteja sua conta").
 * A UI só chama isto após um reauthenticate + verifyOtp bem-sucedido, ou seja,
 * depois que o cliente digitou o código que chegou no e-mail dele. É uma
 * proteção a favor do próprio cliente (garante a recuperação por código), não
 * uma barreira antifraude — por isso basta estar autenticado.
 */
export const markRecoveryVerified = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => z.object({}).partial().parse(input ?? {}))
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin
      .from("profiles")
      .update({ recovery_verified_at: new Date().toISOString() } as any)
      .eq("id", context.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Status da proteção da conta (para a UI decidir se mostra o gate). */
export const myRecoveryStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await supabaseAdmin
      .from("profiles").select("recovery_verified_at").eq("id", context.userId).maybeSingle();
    return { verified: !!(data as any)?.recovery_verified_at };
  });

export const generateTrial = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) =>
    z
      .object({
        deviceId: z.string().trim().max(120).optional(),
        attrs: z.string().trim().max(600).optional(),
        consentId: z.string().uuid().optional(),
      })
      .partial()
      .parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { internalGenerateTrial } = await import("./license.server");

    // Camada 0: banimento + aceite obrigatório do aviso de uso pessoal.
    const { requireNotBanned, linkAccountsAndEnforce } = await import("./ban-engine.server");
    await requireNotBanned(userId, "O teste grátis");
    const { TRIAL_CONSENT_MAX_AGE_MS, TRIAL_TERMS_VERSION } = await import("./ban-rules");
    if (!data?.consentId) {
      throw new Error("Leia e aceite o aviso sobre o teste grátis antes de resgatar.");
    }
    const { data: consent } = await (supabaseAdmin as any)
      .from("trial_consents")
      .select("id, created_at, terms_version")
      .eq("id", data.consentId)
      .eq("user_id", userId)
      .maybeSingle();
    if (
      !consent ||
      consent.terms_version !== TRIAL_TERMS_VERSION ||
      Date.now() - new Date(consent.created_at).getTime() > TRIAL_CONSENT_MAX_AGE_MS
    ) {
      throw new Error("O aceite do aviso expirou. Leia e aceite novamente para resgatar o teste.");
    }

    // Camada 0.5: PROTEÇÃO DA CONTA. O membro precisa ter confirmado que o
    // e-mail dele recebe código antes de investir no teste — assim, se esquecer
    // a senha, o login por código sempre o recupera e ele nunca perde a licença.
    const { data: prof } = await (supabaseAdmin as any)
      .from("profiles").select("recovery_verified_at").eq("id", userId).maybeSingle();
    if (!prof?.recovery_verified_at) {
      throw new Error("RECOVERY_NOT_VERIFIED");
    }

    // Camada 1: regras clássicas (idade da conta, compra anterior, IP).
    const { evaluateTrial, logBlock } = await import("./trial-guard.server");
    const guard = await evaluateTrial({ userId });

    if (!guard.allowed) {
      throw new Error(
        `${guard.reason ?? "Teste indisponível para esta conta."} Se você acha que é um engano, fale com o suporte.`,
      );
    }

    // Camada 2: motor multicamadas (aparelho, hardware, rede, e-mail canônico).
    const { assessAbuse } = await import("./fraud-engine.server");
    const verdict = await assessAbuse({ userId, action: "trial", device: data ?? null });
    if (!verdict.allowed) {
      await logBlock({
        userId,
        ipHash: verdict.ipHash,
        reason: `FRAUD_ENGINE:${verdict.reasons.join(",")}`.slice(0, 200),
      }).catch(() => {});
      throw new Error(verdict.message ?? "Teste indisponível para esta conta.");
    }

    // Sem identificação do aparelho não sai teste (evita aba anônima/limpeza).
    if (!verdict.deviceHash) {
      throw new Error("Não conseguimos identificar seu aparelho. Desative bloqueadores/aba anônima e tente novamente.");
    }

    // Camada 3: grafo de contas — 4+ contas da mesma pessoa = banimento.
    const link = await linkAccountsAndEnforce(userId, verdict);
    if (link.banned) {
      throw new Error("Detectamos várias contas da mesma pessoa. Sua conta foi banida por violar as regras do site.");
    }

    // Provisionamento com resiliência: se falhar o Yaarsa, registramos o bloqueio para auditoria
    try {
      return await internalGenerateTrial(supabaseAdmin, userId, 1, guard.ipHash ?? verdict.ipHash, {
        deviceHash: verdict.deviceHash,
        attrsHash: verdict.attrsHash,
        ipPrefixHash: verdict.ipPrefixHash,
      });
    } catch (e: any) {
      const msg = e.message || "Falha técnica no provisionamento.";
      console.error("[generateTrial] Critical failure:", e);

      await logBlock({ 
        userId, 
        ipHash: guard.ipHash, 
        reason: `PROVISIONING_FAILED: ${msg.slice(0, 100)}` 
      }).catch(() => {});

      // Bloqueio antifraude/duplicidade tem mensagem própria: não mascarar de
      // instabilidade do painel, senão o cliente fica tentando pra sempre.
      if (/teste grátis|já foi utilizado|1 por pessoa|suporte se achar/i.test(msg)) {
        throw new Error(msg);
      }

      throw new Error(`O servidor de licenças está instável no momento. Tente novamente em alguns minutos ou fale com o suporte técnico. (Código: YAARSA_REFUSAL)`);
    }
  });



export const getMyCashbackBalance = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase.from("cashback_ledger").select("amount").eq("user_id", context.userId);
    return { balance: (data ?? []).reduce((s, r) => s + Number(r.amount), 0) };
  });

export const validateCoupon = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => {
    return z.object({ code: z.string().trim().min(1).max(64), planSlug: z.string().trim().max(64).optional() }).parse(input);
  })
  .handler(async ({ data, context }) => {
    { const { getActiveBan } = await import("./ban-engine.server"); if (await getActiveBan(context.userId)) return { coupon: null as null }; }
    const { data: coupon } = await context.supabase
      .from("coupons").select("*").eq("code", data.code.toUpperCase()).eq("active", true).maybeSingle();
    const { evaluateCoupon } = await import("./coupon-rules");
    const verdict = evaluateCoupon(coupon as any, {
      userId: context.userId,
      planSlug: data.planSlug ?? null,
    });
    if (!verdict.ok) return { coupon: null as null };
    return { coupon };
  });


// Whether the current user has ever been marked as a legacy client.
// Drives visibility of the R$ 250 server-renewal card on /planos.
export const getMyLegacyStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("licenses").select("id").eq("user_id", context.userId).eq("is_legacy", true).limit(1);
    if (error) throw new Error(error.message);
    return { isLegacy: (data ?? []).length > 0 };
  });


// ============ Checagem pública "cliente antigo?" ============
// Retorna somente qual painel contém o email (ou null). Sem PII, sem senha.
// Autenticado para evitar enumeração de emails por bots anônimos.
export const checkLegacyEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => {
    return z.object({ email: z.string().trim().email().max(255) }).parse(input);
  })
  .handler(async ({ data }) => {
    const { yaarsaLookupEmailAllPanels } = await import("./yaarsa.server");
    let r: Awaited<ReturnType<typeof yaarsaLookupEmailAllPanels>>;
    try {
      r = await yaarsaLookupEmailAllPanels(data.email.toLowerCase());
    } catch (e: any) {
      throw new Error(`LEGACY_PANEL_UNREACHABLE: ${e?.message || "painel não respondeu"}`);
    }
    const foundIn = (r.details ?? []).filter((d) => d.found).map((d) => d.panel);
    return {
      found: r.found,
      panels: foundIn,
      suggested_tier: foundIn.includes("v46") ? "lifetime_46" : foundIn.includes("v457") ? "monthly_457" : foundIn.includes("v455") ? "weekly" : null,
    };
  });


// ============ Reivindicação da licença por cliente antigo ============
// Cliente informa email + senha + painel confirmado. Verificamos que o email
// existe no painel escolhido, criamos a linha em `licenses` (is_legacy=true,
// taxa R$250/mês) e realinhamos o expire_date no Yaarsa para o próximo dia 20.
export const claimLegacyLicense = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => {
    return z.object({
      email: z.string().trim().email().max(255),
      password: z.string().min(1).max(64),
      panel: z.enum(["v455", "v457", "v46"]),
    }).parse(input);
  })
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const email = data.email.toLowerCase();

    // 1) A licença precisa realmente existir no painel escolhido.
    const { yaarsaLookupEmail, yaarsaVerifyCredentials, yaarsaExtend, encrypt } = await import("./yaarsa.server");
    let lookup: Awaited<ReturnType<typeof yaarsaLookupEmail>>;
    try {
      lookup = await yaarsaLookupEmail(email, data.panel);
    } catch (e: any) {
      throw new Error(`LEGACY_PANEL_UNREACHABLE: ${e?.message || "painel não respondeu"}`);
    }
    if (!lookup.found) {
      throw new Error(
        `LEGACY_EMAIL_NOT_IN_PANEL: o email ${email} não existe no painel ${data.panel === "v46" ? "Shadow 4.6" : data.panel === "v455" ? "Shadow 4.5.5" : "Shadow 4.5.7"}`,
      );
    }
    const credentialCheck = await yaarsaVerifyCredentials(email, data.password, data.panel);
    if (!credentialCheck.available) {
      throw new Error("LEGACY_REVIEW_REQUIRED: este painel não permite confirmar a senha automaticamente; envie a solicitação para análise da equipe no suporte");
    }
    if (!credentialCheck.verified) {
      throw new Error("LEGACY_BAD_PASSWORD: a senha informada não confere com o login antigo");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // 2) Evita duplicidade — se o usuário já reivindicou esse email, devolve.
    const { data: existing } = await supabaseAdmin
      .from("licenses").select("id").eq("user_id", userId).eq("yaarsa_email", email).maybeSingle();
    if (existing) {
      return {
        ok: true, licenseId: existing.id, already: true,
        panel: data.panel, email,
        server_ip: await (await import("./yaarsa.server")).resolvePanelServerHost(data.panel),
        next_renewal: null as string | null, version_tier: data.panel === "v46" ? "lifetime_46" : data.panel === "v455" ? "weekly" : "monthly_457",
      };
    }

    // 2b) Esse email já pertence a outra conta do dashboard? Bloqueia com motivo claro.
    const { data: claimedByOther } = await supabaseAdmin
      .from("licenses").select("id").eq("yaarsa_email", email).neq("user_id", userId).limit(1).maybeSingle();
    if (claimedByOther) {
      throw new Error(
        "LEGACY_ALREADY_CLAIMED: este login antigo já está vinculado a outra conta do dashboard",
      );
    }

    // 3) Alinha o expire_date no Yaarsa até o próximo dia 20 (ciclo de renovação legacy).
    const today = new Date();
    const next20 = new Date(today.getFullYear(), today.getMonth(), 20);
    if (today.getDate() >= 20) next20.setMonth(next20.getMonth() + 1);
    const ymd = next20.toISOString().slice(0, 10);
    let ext: Awaited<ReturnType<typeof yaarsaExtend>>;
    try {
      ext = await yaarsaExtend(email, ymd, data.panel);
    } catch (e: any) {
      throw new Error(`LEGACY_PANEL_UNREACHABLE: ${e?.message || "painel não respondeu ao renovar"}`);
    }
    if (ext.Fail) {
      const f = String(ext.Fail);
      if (/password|senha|credential|unauthor/i.test(f)) {
        throw new Error(`LEGACY_BAD_PASSWORD: ${f}`);
      }
      throw new Error(`LEGACY_PANEL_REJECTED: ${f}`);
    }


    // 4) Persiste a licença legada no dashboard do cliente.
    const usernameGuess = email.split("@")[0].slice(0, 16);
    const versionTier = data.panel === "v46" ? "lifetime_46" : data.panel === "v455" ? "weekly" : "monthly_457";
    const serverIp = await (await import("./yaarsa.server")).resolvePanelServerHost(data.panel);
    const planSlug = data.panel === "v46" ? "login-lifetime" : data.panel === "v455" ? "login-7d" : "login-30d";

    const { data: lic, error: insErr } = await supabaseAdmin.from("licenses").insert({
      user_id: userId,
      plan_slug: planSlug,
      yaarsa_username: usernameGuess,
      yaarsa_email: email,
      yaarsa_password_enc: encrypt(data.password),
      server_ip: serverIp,
      expires_at: next20.toISOString(),
      server_paid_until: ymd,
      is_trial: false,
      is_legacy: true,
      legacy_server_fee_brl: 250,
      version_tier: versionTier,
      panel: data.panel,
    } as any).select("id").single();
    if (insErr || !lic) {
      await supabaseAdmin.from("integration_logs").insert({
        source: `yaarsa-${data.panel}`, action: "legacy_claim", outcome: "error",
        error: insErr?.message || "insert falhou",
        context: { user_id: userId, email } as any,
      });
      throw new Error(`LEGACY_DB_ERROR: ${insErr?.message || "não foi possível registrar a licença"}`);
    }


    await supabaseAdmin.from("integration_logs").insert({
      source: `yaarsa-${data.panel}`, action: "legacy_claim", outcome: "success",
      context: { user_id: userId, email, license_id: lic.id } as any,
    });

    return {
      ok: true, licenseId: lic.id, already: false,
      panel: data.panel, email, server_ip: serverIp,
      next_renewal: ymd, version_tier: versionTier,
    };
  });

/**
 * RE-SINCRONIZAÇÃO GLOBAL (Healer):
 * Verifica licenças que podem estar com divergência entre o banco local e o painel Yaarsa.
 * Se detectada expiração no painel que não condiz com o banco (ou vice-versa),
 * tenta forçar a atualização dos dados e credenciais.
 */
type SyncAllResult = {
  ok: boolean;
  synced: number;
  failed: number;
  details: Array<{ id: string; status: string; message?: string }>;
  message: string;
};

export const syncAllMyLicenses = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<SyncAllResult> => {
    const { supabase, userId } = context;

    // Um "Corrigir Erros" por vez por cliente: cliques repetidos ou várias abas
    // não podem disparar recriação de conta em paralelo no painel.
    const { acquireOpLock, releaseOpLock } = await import("./audit-trail.server");
    const syncLockKey = `license-sync-all:${userId}`;
    let syncLocked = false;
    try {
      syncLocked = await acquireOpLock(syncLockKey, 120, userId);
      if (!syncLocked) {
        throw new Error(
          "A correção anterior ainda está rodando. Aguarde alguns segundos e recarregue a página para ver o resultado.",
        );
      }
    } catch (e: any) {
      if (String(e?.message ?? "").startsWith("A correção anterior")) throw e;
    }

    try {
    const { data: licenses } = await supabase
      .from("licenses")
      .select("*")
      .eq("user_id", userId)
      .is("disabled_at", null)
      .eq("revoked", false);

    if (!licenses || licenses.length === 0)
      return {
        ok: true,
        synced: 0,
        failed: 0,
        details: [] as Array<{ id: string; status: string; message?: string }>,
        message: "Nenhuma licença ativa para corrigir.",
      };

    const { yaarsaExtend } = await import("./yaarsa.server");
    const { healLicenseLogin } = await import("./license-heal.server");
    const results: Array<{ id: string; status: string; message?: string }> = [];

    for (const lic of licenses) {
      const panel = (lic as any).panel ?? "v457";
      const expiresAt = lic.expires_at ? new Date(lic.expires_at) : null;
      
      // Se a licença está pausada, forçamos o bloqueio no painel para garantir sincronia.
      if (lic.suspended_at) {
        try {
          // Bloqueio por data antiga (1970)
          const yr = await yaarsaExtend(lic.yaarsa_email, "1970-01-01", panel);
          
          // Se falhar a data e não for 1005 (not found), tentamos ontem como fallback
          if (yr.Fail && !/1005|não encontrado|not found/i.test(yr.Fail)) {
             await yaarsaExtend(lic.yaarsa_email, yesterdayYMD(), panel);
          }
          
          results.push({ id: lic.id, status: "pause_verified" });
        } catch (e) {
          results.push({ id: lic.id, status: "failed" });
        }
        continue;
      }

      // Usa exatamente o mesmo motor do botão por licença e do admin. Ele cria
      // a conta ausente ou apaga/recria com as MESMAS credenciais e confirma a
      // presença no painel antes de declarar sucesso.
      // Licença vitalícia não tem `expires_at` — antes ela era pulada e o
      // botão "Corrigir Erros" nunca reparava esse login.
      try {
        const healed = await healLicenseLogin(
          {
            id: lic.id,
            user_id: userId,
            plan_slug: (lic as any).plan_slug ?? null,
            yaarsa_username: lic.yaarsa_username,
            yaarsa_email: lic.yaarsa_email,
            yaarsa_password_enc: lic.yaarsa_password_enc,
            panel: (lic as any).panel ?? null,
            expires_at: lic.expires_at,
            is_trial: (lic as any).is_trial ?? null,
            server_ip: (lic as any).server_ip ?? null,
          },
          { reason: "cliente_corrigir_erros_dashboard" },
        );
        // Depois de garantir que a conta existe, alinhamos a validade do painel
        // com a validade salva aqui — era a divergência que fazia o login
        // vencer antes (ou continuar ativo depois) do prazo mostrado no site.
        let expiryNote: string | undefined;
        if (expiresAt && (lic as any).plan_slug !== "login-lifetime") {
          const { setExpiryAnyPanel } = await import("./license-cron.server");
          const sync = await setExpiryAnyPanel(lic.yaarsa_email, (lic as any).panel, expiresAt);
          if (sync.status === "failed") {
            expiryNote = `validade não confirmada no painel (${sync.error ?? "sem resposta"})`;
          }
        }
        results.push({
          id: lic.id,
          status: healed.action,
          message: expiryNote ? `${healed.message} — ${expiryNote}` : healed.message,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        console.error(`[syncAllMyLicenses] Fail for ${lic.id}:`, e);
        results.push({ id: lic.id, status: "failed", message });
      }
    }

    const synced = results.filter((r) => r.status !== "failed").length;
    const failed = results.filter((r) => r.status === "failed").length;
    return {
      ok: failed === 0,
      synced,
      failed,
      details: results,
      message:
        failed === 0
          ? `${synced} licença(s) corrigida(s) e confirmada(s) no painel.`
          : `${synced} licença(s) corrigida(s); ${failed} não puderam ser confirmadas.`,
    };
    } finally {
      if (syncLocked) await releaseOpLock(syncLockKey);
    }
  });



/**
 * TROCAR A SENHA DO PAINEL (cliente).
 * Aplica a nova senha no painel BTmob/Yaarsa e só grava no banco depois que o
 * painel confirmou — assim o que o cliente vê no site é sempre o que funciona
 * no login. Licença pausada não troca senha (a senha de pausa é temporária).
 */
export const changeMyLicensePassword = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) =>
    z.object({
      licenseId: z.string().uuid(),
      newPassword: z
        .string()
        .trim()
        .superRefine((v, ctx) => {
          if (isPasswordValid(v)) return;
          ctx.addIssue({
            code: "custom",
            message:
              passwordError(v) ??
              "Senha fora da política: use 8+ caracteres com maiúscula, minúscula, número e um especial (@ # . _ -).",
          });
        }),
    }).parse(input),
  )


  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic } = await supabase
      .from("licenses").select("*").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (!lic) throw new Error("Licença não encontrada.");
    if ((lic as any).disabled_at) throw new Error("Esta licença está desativada.");
    if ((lic as any).suspended_at) throw new Error("Despause a licença antes de trocar a senha.");

    const panel = (lic as any).panel ?? "v457";
    const { yaarsaSetPassword, encrypt } = await import("./yaarsa.server");
    const { sha256Hex } = await import("./password-safety.server");
    const { acquireOpLock, releaseOpLock, recordLicenseAudit } = await import("./audit-trail.server");

    // Uma troca de senha por vez nesta licença (cliques repetidos / várias abas).
    const lockKey = `license-password:${lic.id}`;
    if (!(await acquireOpLock(lockKey, 60, userId))) {
      throw new Error("Já estamos trocando a senha desta licença. Aguarde alguns segundos.");
    }

    try {
    // A licença pode estar marcada com o painel errado (migração, correção
    // manual). Tentamos o painel dela primeiro e, se a conta não for
    // encontrada, os outros — assim o botão para de "não fazer nada".
    const { isPanelUsable } = await import("./yaarsa.server");
    const order = ([panel, "v457", "v455", "v46"] as any[])
      .filter((p, i, a) => a.indexOf(p) === i)
      .filter((p) => isPanelUsable(p));
    if (order.length === 0) order.push(panel);
    let pr: any = { Fail: "Painel não respondeu" };
    let usedPanel = panel;
    for (const p of order) {
      try {
        pr = await yaarsaSetPassword(
          lic.yaarsa_email, data.newPassword, p, lic.yaarsa_username, (lic as any).expires_at ?? null,
        );
      } catch (e: any) {
        pr = { Fail: String(e?.message ?? e) };
      }
      usedPanel = p;
      if (!pr.Fail) break;
      const { looksLikeMissingAccount } = await import("./yaarsa.server");
      if (!looksLikeMissingAccount(pr.Fail)) break;
    }
    if (pr.Fail) {
      const { looksLikeMissingAccount } = await import("./yaarsa.server");
      if (looksLikeMissingAccount(pr.Fail)) {
        throw new Error("Sua conta não foi localizada no painel. Use o botão 'Reparar acesso' e tente de novo.");
      }
      throw new Error(`O painel não aceitou a troca de senha agora (${String(pr.Fail).slice(0, 120)}). Tente novamente em alguns minutos.`);
    }

    // O painel pode ter recriado a conta pelo fallback `add`: reempurramos a
    // data real da licença para o painel, mantendo site e BTmob sincronizados.
    if ((lic as any).expires_at) {
      try {
        const { yaarsaExtend } = await import("./yaarsa.server");
        const { panelExpireDateFor } = await import("./panel-integrity.server");
        await yaarsaExtend(lic.yaarsa_email, panelExpireDateFor(lic as any), usedPanel);
      } catch { /* best-effort */ }
    }


    // Confere no painel se a senha realmente ficou gravada (quando o painel
    // expõe leitura). `verified: null` = painel não permite consultar.
    let verified: boolean | null = null;
    try {
      const { yaarsaReadAccount } = await import("./yaarsa.server");
      const acc = await yaarsaReadAccount(lic.yaarsa_email, usedPanel);
      if (acc.known && acc.password) verified = acc.password === data.newPassword;
    } catch { /* best-effort */ }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { updateLicenseTolerant } = await import("./license-password.server");
    // Colunas opcionais (fingerprint/painel) podem não existir em bancos
    // atrasados; o helper descarta só o que faltar e salva a senha do cliente.
    let upErr: { message: string } | null = null;
    try {
      await updateLicenseTolerant(supabaseAdmin, lic.id, {
        yaarsa_password_enc: encrypt(data.newPassword),
        password_fingerprint: sha256Hex(data.newPassword),
        ...(usedPanel !== panel ? { panel: usedPanel } : {}),
      });
    } catch (e: any) {
      upErr = { message: String(e?.message ?? e) };
    }
    if (upErr) {
      // Não podemos deixar o painel com uma senha que o site não conhece:
      // devolvemos a senha anterior antes de avisar o cliente.
      let rolledBack = false;
      try {
        const { decrypt } = await import("./yaarsa.server");
        const previous = decrypt((lic as any).yaarsa_password_enc);
        if (previous && previous.length >= 4) {
          const rb = await yaarsaSetPassword(lic.yaarsa_email, previous, usedPanel, lic.yaarsa_username);
          rolledBack = !rb.Fail;
        }
      } catch { /* best-effort */ }

      try {
        await supabaseAdmin.from("integration_logs").insert({
          source: `yaarsa-${usedPanel}`, action: "license_password_change", outcome: "error",
          error: upErr.message,
          context: { license_id: lic.id, user_id: userId, rolled_back: rolledBack } as any,
        } as any);
      } catch { /* telemetria best-effort */ }
      throw new Error(
        rolledBack
          ? "Não deu para salvar a nova senha aqui, então voltamos a senha anterior no painel. Continue usando a senha antiga e tente de novo."
          : "Senha trocada no painel, mas falhou ao salvar aqui. Fale com o suporte.",
      );
    }

    await supabaseAdmin.from("integration_logs").insert({
      source: `yaarsa-${usedPanel}`, action: "license_password_change",
      outcome: verified === false ? "warning" : "success",
      context: {
        license_id: lic.id, user_id: userId,
        panel_action: (pr as any).action ?? null, panel_verified: verified,
      } as any,
    } as any);

    await recordLicenseAudit({
      licenseId: lic.id,
      userId,
      actorId: userId,
      actorKind: "customer",
      eventType: "password_change",
      reason: "Cliente trocou a senha do login pelo site",
      yaarsaEmail: lic.yaarsa_email,
      panel: usedPanel,
      expiresBefore: (lic as any).expires_at ?? null,
      expiresAfter: (lic as any).expires_at ?? null,
      details: { panel_action: (pr as any).action ?? null, panel_verified: verified },
    });


    if (verified === false) {
      throw new Error(
        "O painel aceitou a troca, mas a senha conferida não bateu. Tente novamente ou fale com o suporte.",
      );
    }

    return {
      ok: true,
      verified,
      message: verified
        ? "Senha atualizada e conferida no painel. Use a nova senha no BTmob."
        : "Senha atualizada no painel. Use a nova senha no BTmob.",
    };
    } finally {
      await releaseOpLock(lockKey);
    }
  });



/**
 * REPARAR ACESSO (cliente).
 * Mesma rotina que o suporte usa: "sacode" o registro no painel (empurra a data
 * e volta) e reaplica a senha guardada. Resolve o caso do teste grátis que é
 * criado no banco mas não loga no BTmob por dessincronia.
 */
export const repairMyLicenseAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => z.object({ licenseId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic } = await supabase
      .from("licenses").select("*").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (!lic) throw new Error("Licença não encontrada.");
    if ((lic as any).disabled_at) throw new Error("Esta licença está desativada.");
    if ((lic as any).suspended_at) throw new Error("Esta licença está pausada — despause para reparar o acesso.");
    if ((lic as any).revoked || ((lic as any).expires_at && new Date((lic as any).expires_at).getTime() <= Date.now())) {
      throw new Error("Esta licença está vencida ou revogada. Renove o acesso antes de tentar o reparo.");
    }

    const { healLicenseLogin } = await import("./license-heal.server");
    const { isTransientPanelFail } = await import("./panel-retry.server");
    const payload = {
      id: lic.id,
      user_id: userId,
      plan_slug: (lic as any).plan_slug ?? null,
      yaarsa_username: lic.yaarsa_username,
      yaarsa_email: lic.yaarsa_email,
      yaarsa_password_enc: lic.yaarsa_password_enc,
      panel: (lic as any).panel ?? null,
      expires_at: (lic as any).expires_at ?? null,
      is_trial: (lic as any).is_trial ?? null,
      server_ip: (lic as any).server_ip ?? null,
    };

    // O painel cai por alguns segundos com frequência. Em falha passageira
    // tentamos de novo aqui mesmo, para o cliente não precisar clicar duas vezes.
    // Prazo total: o servidor corta pedidos longos e o botão ficava girando
    // para sempre. Passado o prazo, devolvemos um erro claro.
    const deadline = Date.now() + 24000;
    const withDeadline = <T,>(p: Promise<T>) =>
      Promise.race([
        p,
        new Promise<never>((_, rej) =>
          setTimeout(
            () => rej(new Error("O painel demorou demais para responder. Espere 1 minuto, teste o login e, se não entrar, tente reparar de novo.")),
            Math.max(1000, deadline - Date.now()),
          ),
        ),
      ]);
    let result;
    try {
      result = await withDeadline(healLicenseLogin(payload, { reason: "cliente_corrigir_erros" }));
    } catch (e: any) {
      const msg = String(e?.message ?? e);
      if (!isTransientPanelFail(msg) || deadline - Date.now() < 8000 || /demorou demais/.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 1000));
      result = await withDeadline(healLicenseLogin(payload, { reason: "cliente_corrigir_erros_retry" }));
    }

    return {
      ok: true,
      action: result.action,
      steps: result.steps,
      credentials: result.credentials,
      message: result.message,
      warning: result.warning,
    };
  });

const SERVER_LABELS: Record<string, string> = {
  v455: "Shadow 4.5.5 (semanal)",
  v457: "Shadow 4.5.7 (mensal)",
  v46: "Shadow 4.6 (vitalício)",
};

/** Opções de servidor pro cliente trocar a própria licença (só os que estão online). */
export const listMyServerOptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: any) => z.object({ licenseId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic } = await supabase
      .from("licenses").select("panel, server_ip").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (!lic) throw new Error("Licença não encontrada.");
    const y = await import("./yaarsa.server");
    await y.refreshPanelOverrides(true);
    const { getSetting } = await import("./app-settings.server");
    const maint = (await getSetting<Record<string, boolean>>("panel_maintenance")) ?? {};
    let current = (lic as any).panel as string | null;
    if (!current && (lic as any).server_ip) { try { current = y.panelForHost((lic as any).server_ip); } catch { current = null; } }
    const options = (["v455", "v457", "v46"] as const).map((k) => ({
      key: k,
      label: SERVER_LABELS[k],
      available: (y.hasPanelServer(k) || y.isPanelUsable(k)) && !maint[k],
      current: k === current,
    }));
    return { current, options };
  });

/**
 * O CLIENTE troca a própria licença de servidor. A conta é recriada no servidor
 * novo preservando a validade (reaproveita healLicenseLogin, que cuida do
 * add/remove/cexpire e da data), grava panel+server_ip novos e remove a conta
 * do servidor antigo. Trava: 1 troca a cada 2h por licença (anti-abuso), só
 * servidores online/fora de manutenção, dono, licença ativa.
 */
export const changeMyLicenseServer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: any) => z.object({ licenseId: z.string().uuid(), targetPanel: z.enum(["v455", "v457", "v46"]) }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic } = await supabase
      .from("licenses").select("*").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (!lic) throw new Error("Licença não encontrada.");
    if ((lic as any).disabled_at) throw new Error("Esta licença está desativada.");
    if ((lic as any).suspended_at) throw new Error("Esta licença está pausada — despause antes de trocar de servidor.");
    if ((lic as any).revoked || ((lic as any).expires_at && new Date((lic as any).expires_at).getTime() <= Date.now())) {
      throw new Error("Esta licença está vencida ou revogada. Renove antes de trocar de servidor.");
    }

    const y = await import("./yaarsa.server");
    await y.refreshPanelOverrides(true);
    let oldPanel = (lic as any).panel as string | null;
    if (!oldPanel && (lic as any).server_ip) { try { oldPanel = y.panelForHost((lic as any).server_ip); } catch { oldPanel = null; } }
    if (data.targetPanel === oldPanel) throw new Error("A licença já está nesse servidor.");

    const { getSetting } = await import("./app-settings.server");
    const maint = (await getSetting<Record<string, boolean>>("panel_maintenance")) ?? {};
    if (maint[data.targetPanel]) throw new Error("Esse servidor está em manutenção. Escolha outro.");
    if (!(y.hasPanelServer(data.targetPanel) || y.isPanelUsable(data.targetPanel))) {
      throw new Error("Esse servidor não está disponível agora.");
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // Anti-abuso: no máximo 1 troca a cada 2h por licença (cada troca mexe no painel).
    const since = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    const { data: recent } = await (supabaseAdmin as any)
      .from("integration_logs").select("id")
      .eq("action", "client_change_server").gte("created_at", since)
      .contains("context", { license_id: (lic as any).id }).limit(1);
    if (recent && recent.length) {
      throw new Error("Você trocou de servidor há pouco. Espere um pouco antes de trocar de novo.");
    }

    const targetIp = await y.resolvePanelServerHost(data.targetPanel);
    const { healLicenseLogin } = await import("./license-heal.server");
    const result = await healLicenseLogin(
      {
        id: (lic as any).id,
        user_id: userId,
        plan_slug: (lic as any).plan_slug ?? null,
        yaarsa_username: (lic as any).yaarsa_username,
        yaarsa_email: (lic as any).yaarsa_email,
        yaarsa_password_enc: (lic as any).yaarsa_password_enc,
        panel: data.targetPanel,
        expires_at: (lic as any).expires_at ?? null,
        is_trial: (lic as any).is_trial ?? null,
        server_ip: targetIp,
      },
      { reason: "cliente_trocar_servidor" },
    );

    // Consistência garantida (heal pode não gravar o panel).
    await (supabaseAdmin as any).from("licenses")
      .update({ panel: data.targetPanel, server_ip: targetIp }).eq("id", (lic as any).id);

    // Remove do servidor antigo (best-effort: se estiver offline, não trava a troca).
    try {
      if (oldPanel && oldPanel !== data.targetPanel) {
        await y.yaarsaRemoveAccount((lic as any).yaarsa_email, oldPanel as any);
      }
    } catch { /* best-effort */ }

    await (supabaseAdmin as any).from("integration_logs").insert({
      source: `yaarsa-${data.targetPanel}`, action: "client_change_server", outcome: "success",
      context: { user_id: userId, license_id: (lic as any).id, from: oldPanel, to: data.targetPanel },
    }).then(() => {}, () => {});

    return {
      ok: true,
      panel: data.targetPanel,
      server_ip: targetIp,
      credentials: result.credentials,
      message: `Pronto — sua licença agora está no ${SERVER_LABELS[data.targetPanel]}. No BTmob use o servidor ${targetIp}.`,
    };
  });

/**
 * "PERDEU SEU 2FA?" (cliente): recria o acesso do zero — gera um login NOVO e
 * apaga o antigo. O 2FA do arquivo BTMob fica só no aparelho do cliente e não
 * tem recuperação; a saída é um acesso novo. Operação destrutiva, com trava de
 * 30 dias (nem a equipe adianta). Ordem segura: cria o novo ANTES de remover o
 * antigo, então uma falha na criação nunca deixa o cliente sem conta.
 */
export const reset2faMyLicenseAccess = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => z.object({ licenseId: z.string().uuid(), confirm: z.literal(true) }).parse(input))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: lic } = await supabase
      .from("licenses").select("*").eq("id", data.licenseId).eq("user_id", userId).maybeSingle();
    if (!lic) throw new Error("Licença não encontrada.");
    if ((lic as any).disabled_at) throw new Error("Esta licença está desativada.");
    if ((lic as any).suspended_at) throw new Error("Esta licença está pausada — despause antes de recriar o acesso.");
    if ((lic as any).revoked || ((lic as any).expires_at && new Date((lic as any).expires_at).getTime() <= Date.now())) {
      throw new Error("Esta licença está vencida ou revogada. Renove o acesso antes de recriar o login.");
    }

    // Trava de 30 dias (regra pura e testável).
    const { canReset2fa } = await import("./twofa-reset-rules");
    const gate = canReset2fa((lic as any).last_2fa_reset_at ?? null);
    if (!gate.ok) throw new Error(gate.message);

    const y = await import("./yaarsa.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const panel = ((lic as any).panel ?? "v457") as any;
    const ymd = (d: Date) => d.toISOString().slice(0, 10);
    const expireDate = (lic as any).expires_at
      ? ymd(new Date((lic as any).expires_at))
      : y.expireDateFor((lic as any).plan_slug ?? "login-30d");

    // 1) Cria o NOVO acesso primeiro. Se falhar, o antigo continua intacto.
    const creds = y.generateCredentials();
    const created: any = await y.yaarsaCreateAccount({
      username: creds.username, email: creds.email, password: creds.password,
      planSlug: (lic as any).plan_slug || "login-30d", totalPaid: 0,
      additionalInfo: `shadow-2fa-reset-${String(lic.id).slice(0, 8)}`,
      panel, expireDate,
    });
    const okText = String(created?.Success ?? "");
    if (created?.Fail || !/account created/i.test(okText)) {
      throw new Error(
        `O servidor não criou o novo acesso: ${String(created?.Fail ?? okText).slice(0, 120) || "sem resposta"}. Nada foi alterado.`,
      );
    }

    // 2) Remove o acesso ANTIGO (best-effort — não bloqueia se já sumiu).
    const oldEmail = (lic as any).yaarsa_email as string | null;
    if (oldEmail) {
      const rem = await y.yaarsaRemoveAccount(oldEmail, panel);
      if (rem.Fail && !/not.*found|inexist|1005/i.test(rem.Fail)) {
        await supabaseAdmin.from("integration_logs").insert({
          source: `yaarsa-${panel}`, action: "client_2fa_reset_remove_old", outcome: "warn",
          error: rem.Fail, context: { license_id: lic.id, user_id: userId, old_email: oldEmail } as any,
        } as any);
      }
    }

    // 3) Grava as novas credenciais + marca o cooldown de 30 dias.
    const serverIp = (() => { try { return y.panelServerHost(panel); } catch { return (lic as any).server_ip ?? null; } })();
    const { error: upErr } = await supabaseAdmin.from("licenses").update({
      yaarsa_username: creds.username,
      yaarsa_email: creds.email,
      yaarsa_password_enc: y.encrypt(creds.password),
      ...(serverIp ? { server_ip: serverIp } : {}),
      revoked: false,
      last_2fa_reset_at: new Date().toISOString(),
    } as any).eq("id", lic.id).eq("user_id", userId);
    if (upErr) throw new Error(upErr.message);

    await supabaseAdmin.from("integration_logs").insert({
      source: `yaarsa-${panel}`, action: "client_2fa_reset", outcome: "success",
      context: { license_id: lic.id, user_id: userId, new_email: creds.email, expire_date: expireDate } as any,
    } as any);

    return {
      ok: true,
      credentials: { username: creds.username, email: creds.email, password: creds.password },
      message: "Acesso recriado. Entre com o novo login e configure o 2FA de novo no app — guarde o QR/segredo em local seguro.",
    };
  });

/**
 * "JÁ PAGUEI A TAXA DO SERVIDOR" (cliente).
 * Reprocessa a última renovação de servidor paga do cliente: empurra todas as
 * licenças ativas para o próximo dia 20 e tira o bloqueio por atraso, sem
 * depender do webhook ter chegado.
 */
export const resyncMyServerRenewal = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) =>
    z.object({ licenseId: z.string().uuid().optional() }).parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { nextDay20 } = await import("./admin-shared");

    // 1) Existe pagamento de servidor confirmado nos últimos 45 dias?
    const since = new Date(Date.now() - 45 * 86400000).toISOString();
    const { data: serverPlans } = await supabaseAdmin
      .from("plans").select("slug").eq("category", "server");
    const serverSlugs = (serverPlans ?? []).map((p: any) => p.slug);

    const { data: paidOrders } = await supabaseAdmin
      .from("orders")
      .select("id, plan_slug, status, paid_at, created_at")
      .eq("user_id", userId)
      .eq("status", "paid")
      .gt("created_at", since)
      .order("created_at", { ascending: false })
      .limit(20);

    const renewal = (paidOrders ?? []).find(
      (o: any) => serverSlugs.includes(o.plan_slug) || /server|servidor|renov/i.test(o.plan_slug ?? ""),
    );

    // 2) Estado atual das licenças pagas do cliente.
    const paidUntil = nextDay20();
    const { yaarsaExtend, yaarsaReadAccount } = await import("./yaarsa.server");
    const { planServerRenewal, reconcilePanelExpiry } = await import("./server-renewal");

    const licQuery = supabaseAdmin
      .from("licenses").select("*")
      .eq("user_id", userId).eq("is_trial", false).is("disabled_at", null);
    const { data: lics } = data?.licenseId
      ? await licQuery.eq("id", data.licenseId)
      : await licQuery;

    let fixed = 0;
    let alignedFromPanel = 0;
    const details: Array<Record<string, unknown>> = [];

    for (const l of (lics ?? []) as any[]) {
      if (l.suspended_at) continue;

      // O suporte pode já ter corrigido a data direto no painel. Lemos antes
      // de mexer para nunca encurtar o acesso de quem já está regularizado.
      let panelDate: string | null = null;
      try {
        const acc = await yaarsaReadAccount(l.yaarsa_email, l.panel ?? "v457");
        panelDate = acc.known ? acc.expireDate : null;
      } catch { /* best-effort */ }

      if (renewal) {
        const plan = planServerRenewal(l, paidUntil);
        const rec = reconcilePanelExpiry(plan.panelExpireDate, panelDate, plan.patch.expires_at);
        if (rec.shouldPush) {
          try { await yaarsaExtend(l.yaarsa_email, rec.effectivePanelDate, l.panel ?? "v457"); }
          catch { /* best-effort */ }
        } else {
          alignedFromPanel++;
        }
        await supabaseAdmin
          .from("licenses")
          .update({ ...plan.patch, expires_at: rec.dbExpiresAt } as any)
          .eq("id", l.id).eq("user_id", userId);
        fixed++;
        details.push({ id: l.id, panel_date: panelDate, applied: rec.effectivePanelDate, from_panel: rec.alreadyAhead });
        continue;
      }

      // Sem pagamento localizado: ainda assim reconciliamos quando o painel já
      // mostra uma data futura maior que a do site (ajuste manual do suporte).
      const panelMs = panelDate ? Date.parse(`${panelDate}T23:59:59.000Z`) : NaN;
      const dbMs = l.expires_at ? Date.parse(l.expires_at) : null;
      const panelAhead =
        Number.isFinite(panelMs) && panelMs > Date.now() && (dbMs === null || panelMs > dbMs);
      if (panelAhead) {
        const patch: Record<string, unknown> = {
          expires_at: l.expires_at === null ? null : new Date(panelMs).toISOString(),
          revoked: false,
          server_overdue_at: null,
        };
        if (!l.suspended_at) patch['status'] = "active";
        await supabaseAdmin.from("licenses").update(patch as any).eq("id", l.id).eq("user_id", userId);
        alignedFromPanel++;
        details.push({ id: l.id, panel_date: panelDate, from_panel: true });
      }
    }

    if (!renewal && alignedFromPanel === 0) {
      return {
        ok: false,
        message:
          "Não encontramos um pagamento de servidor confirmado na sua conta nos últimos 45 dias, e o painel também não mostra uma data mais recente. Se você acabou de pagar, aguarde alguns minutos ou envie o comprovante no suporte.",
      };
    }

    await supabaseAdmin.from("integration_logs").insert({
      source: "self-service",
      action: "server_renewal_resync",
      outcome: fixed || alignedFromPanel ? "success" : "warning",
      context: {
        user_id: userId, order_id: renewal?.id ?? null, licenses: fixed,
        aligned_from_panel: alignedFromPanel, paid_until: paidUntil.toISOString(), details,
      } as any,
    } as any);

    if (!renewal) {
      return {
        ok: true,
        fixed: alignedFromPanel,
        message: `Seu acesso já estava regularizado no painel — sincronizamos ${alignedFromPanel} licença${alignedFromPanel === 1 ? "" : "s"} com a data correta.`,
      };
    }

    return {
      ok: true,
      fixed,
      aligned_from_panel: alignedFromPanel,
      paid_until: paidUntil.toISOString(),
      message: fixed
        ? alignedFromPanel
          ? `Renovação conferida em ${fixed} licença${fixed === 1 ? "" : "s"} — o painel já estava com uma data maior e ela foi preservada.`
          : `Renovação aplicada em ${fixed} licença${fixed === 1 ? "" : "s"} — válida até ${paidUntil.toLocaleDateString("pt-BR")}.`
        : "Pagamento localizado, mas nenhuma licença ativa foi encontrada. Fale com o suporte.",
    };

  });

/**
 * SINCRONIZAR COM O PAINEL (cliente).
 * Lê a data de expiração real no painel Yaarsa e, se o acesso já está liberado
 * por lá (ex.: o suporte acertou a data na mão), reativa a licença aqui e
 * corrige a contagem de dias — sem nunca encurtar o acesso.
 */
export const syncMyLicensesWithPanel = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input: any) => z.object({ licenseId: z.string().uuid().optional() }).parse(input ?? {}))
  .handler(async ({ data, context }) => {
    const { userId } = context;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { syncLicensesWithPanel } = await import("./panel-sync.server");
    const { acquireOpLock, releaseOpLock } = await import("./audit-trail.server");

    // Um sync por cliente de cada vez: cliques repetidos não disparam duas leituras.
    const lockKey = `panel-sync-user:${userId}`;
    if (!(await acquireOpLock(lockKey, 60, "client"))) {
      return {
        ok: true, checked: 0, activated: 0, unchanged: 0, unknown: 0, items: [],
        message: "Sua sincronização já está rodando. Aguarde alguns segundos e recarregue.",
      };
    }

    try {
      const q = supabaseAdmin.from("licenses").select("*").eq("user_id", userId).is("disabled_at", null);
      const { data: lics } = data?.licenseId ? await q.eq("id", data.licenseId) : await q;

      const report = await syncLicensesWithPanel((lics ?? []) as any[], { actor: "client", userId });

      const message = report.activated
        ? `Pronto! ${report.activated} licença${report.activated === 1 ? "" : "s"} reativada${report.activated === 1 ? "" : "s"} conforme a data do painel.`
        : report.missing
          ? "Seu login não está mais cadastrado no painel. Use “Reparar acesso” para recriá-lo com a mesma senha."
          : report.confirmed
            ? "Login confirmado no painel — seu acesso está ativo. (Este painel não informa a data de vencimento por aqui.)"
            : report.unknown && !report.unchanged
              ? "O painel não respondeu agora. Tente de novo em instantes ou fale com o suporte."
              : "Tudo conferido: a data do painel é a mesma que aparece aqui. Se o servidor não foi pago, use 'Renovar servidor'.";

      return { ok: true, ...report, message };


    } finally {
      await releaseOpLock(lockKey);
    }

  });
