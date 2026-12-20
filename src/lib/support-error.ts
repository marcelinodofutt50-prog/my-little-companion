/**
 * Traduz erros técnicos das ações do suporte em mensagens claras em português.
 *
 * Os guards do servidor lançam strings cruas ("Forbidden", "NEEDS_FRESH_MFA")
 * que, sem tradução, apareciam como toast em inglês pro atendente. Função pura,
 * sem dependências, pra ser testável e usada em qualquer componente do suporte.
 *
 * Uso: toast.error(supportErrorMessage(e, "Não foi possível fazer X."))
 */
export function supportErrorMessage(e: unknown, fallback: string): string {
  const raw = typeof e === "string" ? e : (e as any)?.message;
  const msg = typeof raw === "string" ? raw.trim() : "";
  if (!msg) return fallback;

  // Sem permissão (assertStaff/assertAdmin -> "Forbidden").
  if (/^forbidden$/i.test(msg) || /\bforbidden\b/i.test(msg)) {
    return "Você não tem permissão para esta ação. Fale com um admin se precisar do acesso.";
  }
  // 2FA fresco exigido (normalmente o diálogo de step-up trata antes de chegar aqui).
  if (/NEEDS_FRESH_MFA/i.test(msg)) {
    return "Confirme o código de verificação em duas etapas (2FA) para concluir esta ação.";
  }
  // Cache de schema do PostgREST desatualizado.
  if (/schema cache|PGRST1\d\d|could not find/i.test(msg)) {
    return "O sistema está sincronizando. Tente de novo em alguns instantes.";
  }
  // Já é uma mensagem legível (tem espaço e não parece código) -> mostra como veio.
  if (/\s/.test(msg) && !/^[A-Z_]+$/.test(msg)) return msg;
  // Código cru sem espaço (ex.: algum enum interno) -> usa o fallback do chamador.
  return fallback;
}
