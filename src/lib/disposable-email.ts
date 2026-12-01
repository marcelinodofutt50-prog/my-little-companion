/**
 * Bloqueio de e-mails descartáveis/temporários no cadastro.
 *
 * Lista curada: os domínios vistos abusando do cadastro nos logs + os serviços
 * descartáveis mais comuns. Não é exaustivo (esses domínios são infinitos); o
 * CAPTCHA no Auth é a defesa mais forte a longo prazo. Expandir conforme surgir
 * abuso novo nos logs de auth.
 */
const DISPOSABLE_DOMAINS = new Set<string>([
  // vistos abusando nos logs
  "gotypes.com", "aluminico.com", "jobkeeping.com",
  // serviços descartáveis conhecidos
  "mailinator.com", "guerrillamail.com", "guerrillamail.info", "guerrillamail.net",
  "sharklasers.com", "grr.la", "spam4.me",
  "10minutemail.com", "10minutemail.net", "20minutemail.com",
  "tempmail.com", "temp-mail.org", "tempmailo.com", "tempmail.dev", "tempr.email",
  "throwawaymail.com", "throwam.com", "yopmail.com", "yopmail.fr", "yopmail.net",
  "trashmail.com", "trashmail.de", "wegwerfmail.de", "getnada.com", "nada.email",
  "mohmal.com", "maildrop.cc", "dispostable.com", "fakeinbox.com", "fakemail.net",
  "mailnesia.com", "mintemail.com", "emailondeck.com", "moakt.com", "discard.email",
  "spamgourmet.com", "mailcatch.com", "inboxkitten.com", "1secmail.com", "1secmail.net",
  "mail.tm", "mail7.io", "tmail.ws", "luxusmail.org", "tmpmail.org", "tmpeml.com",
  "burnermail.io", "33mail.com", "emailtemporario.com.br", "cuvox.de", "dayrep.com",
  "einrot.com", "fleckens.hu", "gustr.com", "jourrapide.com", "rhyta.com",
  "superrito.com", "teleworm.us", "armyspy.com",
]);

/** true se o domínio do e-mail é um serviço descartável/temporário conhecido. */
export function isDisposableEmailDomain(email: string): boolean {
  const at = email.lastIndexOf("@");
  if (at < 0) return false;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return DISPOSABLE_DOMAINS.has(domain);
}
