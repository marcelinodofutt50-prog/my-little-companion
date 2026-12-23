/**
 * Regra de posse de um atendimento (quem pode responder).
 *
 * Quando um atendente "assume" o ticket, ele vira o dono e só ele responde.
 * Outro atendente só entra se o dono sumir: o cliente está aguardando E o dono
 * não responde há alguns minutos. Admin pode intervir sempre. É mais confiável
 * que contar mensagens — usa tempo + "cliente aguardando", não um número fixo.
 *
 * Função pura (sem banco/rede) para ser testável e usada igual no servidor e,
 * se quiser, no cálculo de exibição do cliente.
 */

export type TicketPostState = {
  assignedTo: string | null;
  assignedName: string | null;
  assignedAt: string | null;
  lastCustomerAt: string | null;
  lastStaffAt: string | null;
};

export type TicketPostDecision = {
  /** Se este atendente pode enviar agora. */
  allowed: boolean;
  /** Se ao enviar ele passa a ser o dono (assumir/assumir no lugar). */
  takeover: boolean;
  /** Motivo legível quando bloqueado (vazio quando liberado). */
  reason: string;
};

/** Dono inativo por este tempo (com cliente aguardando) libera outro atendente. */
export const TAKEOVER_IDLE_MS = 5 * 60 * 1000;

function ms(v: string | null): number {
  if (!v) return 0;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : 0;
}

export function evaluateTicketPost(
  t: TicketPostState,
  who: { userId: string; isAdmin: boolean },
  now: number,
): TicketPostDecision {
  // Sem dono: quem responder primeiro assume.
  if (!t.assignedTo) return { allowed: true, takeover: true, reason: "" };

  // É o próprio dono: responde à vontade.
  if (t.assignedTo === who.userId) return { allowed: true, takeover: false, reason: "" };

  // Admin pode intervir a qualquer momento (e passa a constar como responsável).
  if (who.isAdmin) return { allowed: true, takeover: true, reason: "" };

  // Outro atendente: só se o cliente estiver aguardando E o dono estiver inativo.
  const lastStaff = t.lastStaffAt ? ms(t.lastStaffAt) : ms(t.assignedAt);
  const lastCustomer = ms(t.lastCustomerAt);
  const clientWaiting = lastCustomer > lastStaff;
  const idleMs = now - lastStaff;

  if (clientWaiting && idleMs >= TAKEOVER_IDLE_MS) {
    return { allowed: true, takeover: true, reason: "" };
  }

  const owner = t.assignedName || "outro atendente";
  const faltam = clientWaiting
    ? `Aguarde: você poderá assumir se ${owner} não responder em alguns minutos.`
    : `Só é possível assumir quando o cliente estiver aguardando e ${owner} não responder.`;
  return {
    allowed: false,
    takeover: false,
    reason: `Este atendimento está com ${owner}. ${faltam}`,
  };
}

/**
 * Estado de posse para a UI do chat (banner/compositor), derivado do mesmo
 * cálculo. "mine" = eu sou o dono; "free" = sem dono; "locked" = de outro e
 * ainda não posso; "takeover" = de outro mas já posso assumir.
 */
export function ticketOwnershipView(
  t: TicketPostState,
  who: { userId: string; isAdmin: boolean },
  now: number,
): { status: "mine" | "free" | "locked" | "takeover"; ownerName: string | null } {
  if (!t.assignedTo) return { status: "free", ownerName: null };
  if (t.assignedTo === who.userId) return { status: "mine", ownerName: t.assignedName ?? null };
  const d = evaluateTicketPost(t, who, now);
  return { status: d.allowed ? "takeover" : "locked", ownerName: t.assignedName ?? null };
}
