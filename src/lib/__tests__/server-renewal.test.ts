import { describe, it, expect } from "vitest";
import {
  planServerRenewal,
  reconcilePanelExpiry,
  nextServerCutoff,
  evaluatePanelSync,
} from "../server-renewal";

const paidUntil = new Date("2027-01-20T23:59:59-03:00");

describe("planServerRenewal", () => {
  it("vitalício (expires_at null) NUNCA vira data finita de licença", () => {
    const plan = planServerRenewal(
      { id: "v", plan_slug: "login-lifetime", expires_at: null, suspended_at: null },
      paidUntil,
    );
    // Regressão: antes gravava o próximo dia 20 aqui, "vencendo" o vitalício.
    expect(plan.patch.expires_at).toBeNull();
    // A mensalidade do servidor ainda avança.
    expect(plan.patch.server_paid_until).toBe(paidUntil.toISOString());
  });

  it("mensal vencido passa a valer até o próximo dia 20", () => {
    const plan = planServerRenewal(
      { id: "m", plan_slug: "login-30d", expires_at: "2026-11-19T23:59:59Z", suspended_at: null },
      paidUntil,
    );
    expect(plan.patch.expires_at).toBe(paidUntil.toISOString());
  });

  it("licença que já vence depois do corte preserva a data maior", () => {
    const plan = planServerRenewal(
      { id: "l", plan_slug: "login-30d", expires_at: "2027-06-01T00:00:00Z", suspended_at: null },
      paidUntil,
    );
    expect(plan.patch.expires_at).toBe("2027-06-01T00:00:00Z");
  });

  it("licença pausada continua pausada (status não vira active)", () => {
    const plan = planServerRenewal(
      { id: "p", plan_slug: "login-30d", expires_at: "2026-11-19T23:59:59Z", suspended_at: "2026-12-01T00:00:00Z" },
      paidUntil,
    );
    expect(plan.patch.status).toBeUndefined();
  });

  it("não-pausada volta a active", () => {
    const plan = planServerRenewal(
      { id: "a", plan_slug: "login-30d", expires_at: "2026-11-19T23:59:59Z", suspended_at: null },
      paidUntil,
    );
    expect(plan.patch.status).toBe("active");
    expect(plan.patch.revoked).toBe(false);
    expect(plan.patch.server_overdue_at).toBeNull();
  });
});

describe("reconcilePanelExpiry", () => {
  it("painel atrás do desejado: empurra o painel para a data desejada", () => {
    const r = reconcilePanelExpiry("2027-01-20", "2026-11-19", "2027-01-20T23:59:59.000Z");
    expect(r.shouldPush).toBe(true);
    expect(r.effectivePanelDate).toBe("2027-01-20");
  });

  it("painel à frente: não encurta, puxa o banco para cima", () => {
    const r = reconcilePanelExpiry("2027-01-20", "2027-03-01", "2027-01-20T23:59:59.000Z");
    expect(r.shouldPush).toBe(false);
    expect(r.alreadyAhead).toBe(true);
  });

  it("vitalício (dbExpiresAt null) continua null mesmo com painel à frente", () => {
    const r = reconcilePanelExpiry("2027-01-20", "2027-03-01", null);
    expect(r.dbExpiresAt).toBeNull();
  });
});

const spDay = (d: Date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

describe("nextServerCutoff", () => {
  it("antes do dia 20 usa o dia 20 deste mês (fuso SP)", () => {
    const d = nextServerCutoff(new Date("2027-01-05T12:00:00-03:00"));
    expect(spDay(d)).toBe("2027-01-20");
  });
  it("no dia 20 ou depois vai para o dia 20 do mês seguinte (fuso SP)", () => {
    const d = nextServerCutoff(new Date("2027-01-20T12:00:00-03:00"));
    expect(spDay(d)).toBe("2027-02-20");
  });
});

describe("evaluatePanelSync", () => {
  const now = Date.parse("2026-12-20T12:00:00Z");
  it("painel com data futura reativa uma licença inativa", () => {
    const d = evaluatePanelSync(
      { id: "x", revoked: true, expires_at: "2026-11-01T00:00:00Z" },
      "2027-02-20",
      now,
    );
    expect(d.action).toBe("activate");
    expect((d.patch as any).revoked).toBe(false);
  });
  it("painel vencido não mexe no site", () => {
    const d = evaluatePanelSync({ id: "x", expires_at: "2026-11-01T00:00:00Z" }, "2026-10-01", now);
    expect(d.action).toBe("expired_on_panel");
    expect(d.patch).toBeNull();
  });
  it("painel ilegível/ausente é unknown (nunca piora)", () => {
    const d = evaluatePanelSync({ id: "x", expires_at: "2026-11-01T00:00:00Z" }, null, now);
    expect(d.action).toBe("unknown");
  });
  it("licença pausada reativada no painel continua pausada no site", () => {
    const d = evaluatePanelSync(
      { id: "x", revoked: true, expires_at: "2026-11-01T00:00:00Z", suspended_at: "2026-12-01T00:00:00Z" },
      "2027-02-20",
      now,
    );
    expect(d.action).toBe("activate");
    expect((d.patch as any).status).toBeUndefined();
  });
});
