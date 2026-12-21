import { describe, it, expect } from "vitest";
import {
  daysUntil,
  severityFromDays,
  licenseKind,
  nextServerDueDate,
  licenseExpiryState,
  remainingUntil,
} from "../expiry";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const DAY = 86400000;

describe("daysUntil", () => {
  it("null/ausente = null", () => {
    expect(daysUntil(null, NOW)).toBeNull();
    expect(daysUntil(undefined, NOW)).toBeNull();
  });
  it("data inválida = null", () => {
    expect(daysUntil("não-é-data", NOW)).toBeNull();
  });
  it("conta os dias que faltam (arredonda pra cima)", () => {
    expect(daysUntil(new Date(NOW + 10 * DAY).toISOString(), NOW)).toBe(10);
  });
});

describe("severityFromDays", () => {
  it("fronteiras 2 (critical) e 5 (warning)", () => {
    expect(severityFromDays(null)).toBeNull();
    expect(severityFromDays(2)).toBe("critical");
    expect(severityFromDays(0)).toBe("critical");
    expect(severityFromDays(5)).toBe("warning");
    expect(severityFromDays(6)).toBeNull();
  });
});

describe("licenseKind", () => {
  it("trial, vitalício e mensal", () => {
    expect(licenseKind({ is_trial: true })).toBe("trial");
    expect(licenseKind({ plan_slug: "login-lifetime" })).toBe("lifetime");
    expect(licenseKind({ plan_slug: "vitalicio-x" })).toBe("lifetime");
    expect(licenseKind({ plan_slug: "login-30d" })).toBe("monthly");
  });
});

describe("nextServerDueDate", () => {
  it("cai sempre no dia 20 e no futuro", () => {
    const d = nextServerDueDate(NOW);
    expect(d.getDate()).toBe(20);
    expect(d.getTime()).toBeGreaterThan(NOW);
  });
});

describe("licenseExpiryState", () => {
  it("mensal: countdown é o fim da licença, servidor é separado", () => {
    const s = licenseExpiryState(
      { plan_slug: "login-30d", expires_at: new Date(NOW + 10 * DAY).toISOString(), server_paid_until: "2027-01-20" },
      NOW,
    );
    expect(s.kind).toBe("monthly");
    expect(s.active).toBe(true);
    expect(s.daysLeft).toBe(10);
    expect(s.countdownAt).not.toBeNull();
  });

  it("vitalício: sem countdown de licença", () => {
    const s = licenseExpiryState({ plan_slug: "login-lifetime", expires_at: null }, NOW);
    expect(s.kind).toBe("lifetime");
    expect(s.countdownAt).toBeNull();
    expect(s.daysLeft).toBeNull();
    expect(s.active).toBe(true);
    expect(s.renewalNote).toContain("vitalícia");
  });

  it("pausada: inativa, dias congelados restaurados", () => {
    const s = licenseExpiryState(
      {
        plan_slug: "login-30d",
        expires_at: "2026-12-30T00:00:00Z",
        expires_at_before_suspend: "2026-12-30T00:00:00Z",
        suspended_at: "2026-12-20T00:00:00Z",
      },
      NOW,
    );
    expect(s.paused).toBe(true);
    expect(s.active).toBe(false);
    expect(s.daysLeft).toBe(10); // 30 - 20 = 10 dias congelados
    expect(s.countdownAt).toBeNull();
  });
});

describe("licenseExpiryState — mensalidade vencida (serverOverdue)", () => {
  const past = "2026-12-10"; // antes de NOW
  const future = "2027-02-20";

  it("vitalício com mensalidade vencida: serverOverdue true e severidade crítica", () => {
    const s = licenseExpiryState({ plan_slug: "login-lifetime", expires_at: null, server_paid_until: past }, NOW);
    expect(s.serverOverdue).toBe(true);
    expect(s.serverSeverity).toBe("critical");
  });

  it("mensalidade em dia: serverOverdue false", () => {
    const s = licenseExpiryState({ plan_slug: "login-lifetime", expires_at: null, server_paid_until: future }, NOW);
    expect(s.serverOverdue).toBe(false);
  });

  it("trial não conta como mensalidade vencida", () => {
    const s = licenseExpiryState({ is_trial: true, server_paid_until: past }, NOW);
    expect(s.serverOverdue).toBe(false);
  });

  it("licença paga por fora é isenta (igual ao corte automático)", () => {
    const s = licenseExpiryState({ plan_slug: "login-lifetime", expires_at: null, server_paid_until: past, paid_externally: true }, NOW);
    expect(s.serverOverdue).toBe(false);
  });

  it("pausada não marca overdue (dias congelados)", () => {
    const s = licenseExpiryState(
      { plan_slug: "login-30d", expires_at: "2026-12-30T00:00:00Z", expires_at_before_suspend: "2026-12-30T00:00:00Z", suspended_at: "2026-12-15T00:00:00Z", server_paid_until: past },
      NOW,
    );
    expect(s.serverOverdue).toBe(false);
  });

  it("sem server_paid_until não é overdue", () => {
    const s = licenseExpiryState({ plan_slug: "login-lifetime", expires_at: null }, NOW);
    expect(s.serverOverdue).toBe(false);
  });
});

describe("remainingUntil", () => {
  it("null = null", () => {
    expect(remainingUntil(null, NOW)).toBeNull();
  });
  it("já vencido = encerrado", () => {
    const r = remainingUntil(new Date(NOW - DAY).toISOString(), NOW)!;
    expect(r.expired).toBe(true);
    expect(r.primary).toBe("00:00:00");
  });
  it("abaixo de 48h mostra horas", () => {
    const r = remainingUntil(new Date(NOW + 10 * 3600_000).toISOString(), NOW)!;
    expect(r.unit).toBe("horas restantes");
    expect(r.primary).toBe("10:00:00");
  });
  it("acima de 48h mostra dias", () => {
    const r = remainingUntil(new Date(NOW + 5 * DAY).toISOString(), NOW)!;
    expect(r.unit).toBe("dias restantes");
    expect(r.primary).toBe("05");
  });
});
