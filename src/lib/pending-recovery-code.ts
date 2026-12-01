/**
 * Guarda, por aba (sessionStorage), que o código de proteção de conta já foi
 * enviado. Serve pra retomar o fluxo quando o usuário sai pro e-mail e volta:
 * se a árvore autenticada re-renderiza/re-monta no foco, o diálogo voltaria
 * pro início e pediria outro código. Com isto, ele retoma na tela do código.
 */
const KEY = "sd_recovery_code_pending";
const TTL_MS = 15 * 60 * 1000; // 15 min: além disso, melhor pedir um novo código.

type Pending = { email: string; at: number };

export function markRecoveryCodeSent(email: string) {
  if (typeof sessionStorage === "undefined") return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ email, at: Date.now() } satisfies Pending));
  } catch { /* storage indisponível: fluxo segue sem retomada */ }
}

export function getPendingRecoveryCode(): Pending | null {
  if (typeof sessionStorage === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(KEY);
    if (!raw) return null;
    const p = JSON.parse(raw) as Pending;
    if (!p?.email || typeof p.at !== "number" || Date.now() - p.at > TTL_MS) {
      sessionStorage.removeItem(KEY);
      return null;
    }
    return p;
  } catch {
    return null;
  }
}

export function clearPendingRecoveryCode() {
  if (typeof sessionStorage === "undefined") return;
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
}
