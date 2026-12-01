/** Mascara um e-mail para exibição: mostra o começo e o domínio, esconde o
 *  meio. Ex.: brayanfelipethomazdl@gmail.com -> "bra••••••@gmail.com". */
export function maskEmail(email: string): string {
  const at = email.indexOf("@");
  if (at <= 0) return email;
  const user = email.slice(0, at);
  const domain = email.slice(at + 1);
  const visible = user.slice(0, Math.min(3, user.length));
  const dots = "•".repeat(Math.max(1, Math.min(6, user.length - visible.length)));
  return `${visible}${dots}@${domain}`;
}

/** URL do webmail do provedor, pra um botão "Abrir e-mail". Cai no Gmail/Outlook
 *  quando reconhece o domínio; senão, não retorna nada. */
export function webmailUrl(email: string): string | null {
  const at = email.indexOf("@");
  if (at < 0) return null;
  const domain = email.slice(at + 1).toLowerCase();
  if (domain === "gmail.com" || domain === "googlemail.com") return "https://mail.google.com/";
  if (domain === "outlook.com" || domain === "hotmail.com" || domain === "live.com" || domain === "msn.com") return "https://outlook.live.com/mail/";
  if (domain === "yahoo.com" || domain === "yahoo.com.br") return "https://mail.yahoo.com/";
  if (domain === "icloud.com" || domain === "me.com") return "https://www.icloud.com/mail/";
  return null;
}
