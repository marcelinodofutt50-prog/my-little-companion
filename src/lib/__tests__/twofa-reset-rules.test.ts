import { describe, it, expect } from "vitest";
import { canReset2fa, TWOFA_RESET_COOLDOWN_MS, TWOFA_RESET_COOLDOWN_DAYS } from "../twofa-reset-rules";

describe("canReset2fa", () => {
  const now = Date.UTC(2026, 10, 29, 12, 0, 0); // 2026-11-29

  it("libera quando nunca resetou", () => {
    expect(canReset2fa(null, now).ok).toBe(true);
    expect(canReset2fa(undefined, now).ok).toBe(true);
  });

  it("libera quando passou dos 30 dias", () => {
    const old = new Date(now - TWOFA_RESET_COOLDOWN_MS - 1).toISOString();
    expect(canReset2fa(old, now).ok).toBe(true);
  });

  it("bloqueia dentro dos 30 dias e informa o prazo", () => {
    const recent = new Date(now - 5 * 24 * 60 * 60 * 1000).toISOString(); // 5 dias atrás
    const gate = canReset2fa(recent, now);
    expect(gate.ok).toBe(false);
    if (!gate.ok) {
      expect(gate.reason).toBe("cooldown");
      expect(gate.daysLeft).toBe(TWOFA_RESET_COOLDOWN_DAYS - 5);
      expect(gate.message).toMatch(/chamado/i); // avisa que staff não adianta
    }
  });

  it("data inválida não trava o cliente", () => {
    expect(canReset2fa("não-é-data", now).ok).toBe(true);
  });

  it("exatamente no limite de 30 dias libera", () => {
    const exactly = new Date(now - TWOFA_RESET_COOLDOWN_MS).toISOString();
    expect(canReset2fa(exactly, now).ok).toBe(true);
  });
});
