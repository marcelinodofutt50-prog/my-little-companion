import { describe, it, expect } from "vitest";
import {
  adminLicenseStatus,
  isAdminLicenseArchived,
  matchesAdminLicenseSearch,
} from "../admin-license-list";

const NOW = Date.parse("2026-12-20T12:00:00Z");
const DAY = 86_400_000;

describe("adminLicenseStatus", () => {
  it("prioridade: revogada vence tudo", () => {
    expect(adminLicenseStatus({ revoked: true, expires_at: null }, NOW)).toBe("revoked");
  });
  it("desativada e pausada", () => {
    expect(adminLicenseStatus({ disabled_at: "2026-12-01T00:00:00Z" }, NOW)).toBe("disabled");
    expect(adminLicenseStatus({ suspended_at: "2026-12-01T00:00:00Z" }, NOW)).toBe("paused");
  });
  it("sem expiração (vitalício) = ativa", () => {
    expect(adminLicenseStatus({ expires_at: null }, NOW)).toBe("active");
  });
  it("data inválida = disabled (não quebra)", () => {
    expect(adminLicenseStatus({ expires_at: "lixo" }, NOW)).toBe("disabled");
  });
  it("vencida, vencendo (<=5d) e ativa (>5d)", () => {
    expect(adminLicenseStatus({ expires_at: new Date(NOW - DAY).toISOString() }, NOW)).toBe("expired");
    expect(adminLicenseStatus({ expires_at: new Date(NOW + 3 * DAY).toISOString() }, NOW)).toBe("expiring");
    expect(adminLicenseStatus({ expires_at: new Date(NOW + 20 * DAY).toISOString() }, NOW)).toBe("active");
  });
});

describe("isAdminLicenseArchived", () => {
  it("pausada nunca vai pro arquivo", () => {
    expect(isAdminLicenseArchived({ suspended_at: "2026-01-01T00:00:00Z" }, NOW)).toBe(false);
  });
  it("vencida há mais de 3 dias arquiva; há menos não", () => {
    expect(isAdminLicenseArchived({ expires_at: new Date(NOW - 5 * DAY).toISOString() }, NOW)).toBe(true);
    expect(isAdminLicenseArchived({ expires_at: new Date(NOW - DAY).toISOString() }, NOW)).toBe(false);
  });
  it("ativa não arquiva", () => {
    expect(isAdminLicenseArchived({ expires_at: new Date(NOW + 20 * DAY).toISOString() }, NOW)).toBe(false);
  });
});

describe("matchesAdminLicenseSearch", () => {
  const row = {
    yaarsa_email: "cliente@gmail.com",
    yaarsa_username: "joao123",
    plan_slug: "login-30d",
    profile: { full_name: "João Silva", email: "joao@site.com" },
  };
  it("busca vazia casa com tudo", () => {
    expect(matchesAdminLicenseSearch(row, "   ")).toBe(true);
  });
  it("casa e-mail, usuário e plano, sem diferenciar maiúsculas", () => {
    expect(matchesAdminLicenseSearch(row, "CLIENTE@gmail")).toBe(true);
    expect(matchesAdminLicenseSearch(row, "joao123")).toBe(true);
    expect(matchesAdminLicenseSearch(row, "30d")).toBe(true);
  });
  it("não casa o que não existe", () => {
    expect(matchesAdminLicenseSearch(row, "inexistente")).toBe(false);
  });
});
