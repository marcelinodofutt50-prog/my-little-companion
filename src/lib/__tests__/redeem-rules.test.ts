import { describe, it, expect } from "vitest";
import {
  checkRedeemCode,
  normalizeRedeemCode,
  describeRedeemCode,
  extendedExpiry,
} from "../redeem-rules";

const NOW = Date.parse("2026-12-20T12:00:00Z");

describe("checkRedeemCode", () => {
  it("código ausente = not_found", () => {
    expect(checkRedeemCode(null, NOW).ok).toBe(false);
    expect((checkRedeemCode(undefined, NOW) as any).reason).toBe("not_found");
  });
  it("desativado = inactive", () => {
    expect((checkRedeemCode({ code: "X", kind: "license_days", active: false }, NOW) as any).reason).toBe("inactive");
  });
  it("vencido = expired", () => {
    const r = checkRedeemCode({ code: "X", kind: "license_days", expires_at: "2026-12-19T00:00:00Z" }, NOW);
    expect((r as any).reason).toBe("expired");
  });
  it("usos esgotados = used_up", () => {
    const r = checkRedeemCode({ code: "X", kind: "license_days", uses: 1, max_uses: 1 }, NOW);
    expect((r as any).reason).toBe("used_up");
  });
  it("max_uses = 0 significa ilimitado", () => {
    expect(checkRedeemCode({ code: "X", kind: "license_days", uses: 999, max_uses: 0 }, NOW).ok).toBe(true);
  });
  it("código válido = ok", () => {
    expect(checkRedeemCode({ code: "X", kind: "license_days", uses: 0, max_uses: 1 }, NOW).ok).toBe(true);
  });
});

describe("normalizeRedeemCode", () => {
  it("tira espaços e deixa maiúsculo", () => {
    expect(normalizeRedeemCode("  shdw-ab12 cd34 ")).toBe("SHDW-AB12CD34");
  });
});

describe("describeRedeemCode", () => {
  it("renovação de servidor", () => {
    expect(describeRedeemCode({ code: "X", kind: "server_renewal" })).toContain("Renovação do servidor");
  });
  it("dias de licença no plural e singular", () => {
    expect(describeRedeemCode({ code: "X", kind: "license_days", days: 30 })).toBe("Licença de 30 dias");
    expect(describeRedeemCode({ code: "X", kind: "license_days", days: 1 })).toBe("Licença de 1 dia");
  });
  it("parceiro usa o rótulo do plano", () => {
    expect(describeRedeemCode({ code: "X", kind: "partner_access", plan_slug: "partner-reseller-60d" })).toContain(
      "Servidor de Revenda",
    );
  });
});

describe("extendedExpiry", () => {
  it("soma sobre o que ainda resta (expiração futura)", () => {
    const future = "2027-01-01T00:00:00Z";
    const got = extendedExpiry(future, 10, NOW).getTime();
    expect(got).toBe(Date.parse(future) + 10 * 86400000);
  });
  it("expiração no passado soma a partir de agora", () => {
    const past = "2026-01-01T00:00:00Z";
    expect(extendedExpiry(past, 10, NOW).getTime()).toBe(NOW + 10 * 86400000);
  });
  it("sem data base (null) soma a partir de agora", () => {
    expect(extendedExpiry(null, 30, NOW).getTime()).toBe(NOW + 30 * 86400000);
  });
  it("mínimo de 1 dia mesmo com 0 ou negativo", () => {
    expect(extendedExpiry(null, 0, NOW).getTime()).toBe(NOW + 86400000);
    expect(extendedExpiry(null, -5, NOW).getTime()).toBe(NOW + 86400000);
  });
});
