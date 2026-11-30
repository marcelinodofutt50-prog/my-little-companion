/**
 * Regras puras do auto-atendimento "Perdeu seu 2FA?" (recriar acesso).
 *
 * O 2FA do arquivo BTMob vive só no aparelho do cliente — ninguém recupera.
 * A saída é recriar o acesso (novo login) e apagar o antigo. Como é destrutivo,
 * trava por 30 dias: nem o próprio cliente nem a equipe conseguem refazer antes
 * do prazo. Mantido puro para ser testável sem o painel/servidor.
 */

/** Janela de bloqueio após um reset de 2FA. */
export const TWOFA_RESET_COOLDOWN_DAYS = 30;
export const TWOFA_RESET_COOLDOWN_MS = TWOFA_RESET_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;

export type TwoFaResetGate =
  | { ok: true }
  | { ok: false; reason: "cooldown"; message: string; nextAllowedAt: string; daysLeft: number };

function formatBrDate(d: Date): string {
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric" });
}

/**
 * Pode recriar o acesso agora? Bloqueia enquanto estiver dentro dos 30 dias do
 * último reset. `lastResetAt` null/indefinido = nunca resetou, então libera.
 */
export function canReset2fa(
  lastResetAt: string | null | undefined,
  now: number = Date.now(),
): TwoFaResetGate {
  if (!lastResetAt) return { ok: true };
  const last = new Date(lastResetAt).getTime();
  if (!Number.isFinite(last)) return { ok: true }; // data inválida não deve travar o cliente
  const elapsed = now - last;
  if (elapsed >= TWOFA_RESET_COOLDOWN_MS) return { ok: true };
  const nextMs = last + TWOFA_RESET_COOLDOWN_MS;
  const daysLeft = Math.max(1, Math.ceil((nextMs - now) / (24 * 60 * 60 * 1000)));
  const nextDate = new Date(nextMs);
  return {
    ok: false,
    reason: "cooldown",
    nextAllowedAt: nextDate.toISOString(),
    daysLeft,
    message:
      `Você já recriou seu acesso há menos de ${TWOFA_RESET_COOLDOWN_DAYS} dias. ` +
      `Só poderá recriar de novo em ${formatBrDate(nextDate)} (faltam ${daysLeft} dia${daysLeft === 1 ? "" : "s"}). ` +
      `Esse prazo é fixo: nem abrindo chamado a equipe consegue adiantar.`,
  };
}
