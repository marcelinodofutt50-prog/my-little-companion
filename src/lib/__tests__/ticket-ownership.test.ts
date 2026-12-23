import { describe, it, expect } from "vitest";
import { evaluateTicketPost, ticketOwnershipView, TAKEOVER_IDLE_MS } from "../ticket-ownership";

const NOW = Date.parse("2026-12-22T20:00:00Z");
const ME = "staff-1";
const OTHER = "staff-2";
const base = {
  assignedTo: null as string | null,
  assignedName: null as string | null,
  assignedAt: null as string | null,
  lastCustomerAt: null as string | null,
  lastStaffAt: null as string | null,
};

describe("evaluateTicketPost", () => {
  it("sem dono: libera e assume", () => {
    const d = evaluateTicketPost(base, { userId: ME, isAdmin: false }, NOW);
    expect(d.allowed).toBe(true);
    expect(d.takeover).toBe(true);
  });

  it("dono responde à vontade, sem reassumir", () => {
    const d = evaluateTicketPost({ ...base, assignedTo: ME }, { userId: ME, isAdmin: false }, NOW);
    expect(d.allowed).toBe(true);
    expect(d.takeover).toBe(false);
  });

  it("outro atendente é bloqueado quando o dono está ativo", () => {
    const d = evaluateTicketPost(
      { ...base, assignedTo: OTHER, assignedName: "João", lastStaffAt: new Date(NOW - 60_000).toISOString(), lastCustomerAt: new Date(NOW - 120_000).toISOString() },
      { userId: ME, isAdmin: false },
      NOW,
    );
    expect(d.allowed).toBe(false);
    expect(d.reason).toContain("João");
  });

  it("outro atendente assume se cliente aguarda e o dono sumiu", () => {
    const d = evaluateTicketPost(
      {
        ...base,
        assignedTo: OTHER,
        assignedName: "João",
        lastStaffAt: new Date(NOW - TAKEOVER_IDLE_MS - 1000).toISOString(),
        lastCustomerAt: new Date(NOW - 30_000).toISOString(),
      },
      { userId: ME, isAdmin: false },
      NOW,
    );
    expect(d.allowed).toBe(true);
    expect(d.takeover).toBe(true);
  });

  it("não assume se o dono sumiu mas o cliente NÃO está aguardando", () => {
    const d = evaluateTicketPost(
      {
        ...base,
        assignedTo: OTHER,
        assignedName: "João",
        lastStaffAt: new Date(NOW - TAKEOVER_IDLE_MS - 1000).toISOString(),
        lastCustomerAt: new Date(NOW - TAKEOVER_IDLE_MS - 5000).toISOString(),
      },
      { userId: ME, isAdmin: false },
      NOW,
    );
    expect(d.allowed).toBe(false);
  });

  it("admin intervém sempre e assume", () => {
    const d = evaluateTicketPost(
      { ...base, assignedTo: OTHER, assignedName: "João", lastStaffAt: new Date(NOW - 10_000).toISOString() },
      { userId: ME, isAdmin: true },
      NOW,
    );
    expect(d.allowed).toBe(true);
    expect(d.takeover).toBe(true);
  });
});

describe("ticketOwnershipView", () => {
  it("free / mine / locked / takeover", () => {
    expect(ticketOwnershipView(base, { userId: ME, isAdmin: false }, NOW).status).toBe("free");
    expect(ticketOwnershipView({ ...base, assignedTo: ME }, { userId: ME, isAdmin: false }, NOW).status).toBe("mine");
    expect(
      ticketOwnershipView(
        { ...base, assignedTo: OTHER, assignedName: "João", lastStaffAt: new Date(NOW - 60_000).toISOString(), lastCustomerAt: new Date(NOW - 120_000).toISOString() },
        { userId: ME, isAdmin: false },
        NOW,
      ).status,
    ).toBe("locked");
    expect(
      ticketOwnershipView(
        { ...base, assignedTo: OTHER, assignedName: "João", lastStaffAt: new Date(NOW - TAKEOVER_IDLE_MS - 1000).toISOString(), lastCustomerAt: new Date(NOW - 30_000).toISOString() },
        { userId: ME, isAdmin: false },
        NOW,
      ).status,
    ).toBe("takeover");
  });
});
