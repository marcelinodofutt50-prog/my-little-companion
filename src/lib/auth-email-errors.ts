/**
 * Detecta o erro de limite de envio de e-mail do Supabase Auth
 * (HTTP 429 / `over_email_send_rate_limit`). É a causa mais comum de
 * "não foi possível enviar o código": o provedor de e-mail recusa o envio
 * por excesso de mensagens, não um bug do fluxo. Conserto definitivo é
 * configurar SMTP próprio no Supabase; no cliente, orientamos a aguardar.
 */
export function isEmailRateLimitError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: number; code?: string; message?: string };
  return (
    e.status === 429 ||
    e.code === "over_email_send_rate_limit" ||
    /rate limit|over_email_send_rate_limit/i.test(e.message ?? "")
  );
}
