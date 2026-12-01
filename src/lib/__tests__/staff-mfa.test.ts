import { beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ roles: [] as { role: string }[] }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: () => ({ select: () => ({ eq: async () => ({ data: state.roles, error: null }) }) }) } }));
import { assertStaffRole, assertFreshMfa } from "../roles.server";
beforeEach(() => { state.roles = []; });

describe("2FA fresco para ações destrutivas (assertFreshMfa)", () => {
  it("passa quando mfa_stepup_ok=true (aal2 ou conta sem 2FA)", async () => {
    const context = { userId: "admin", supabase: { rpc: async (name: string) => ({ data: name === "mfa_stepup_ok", error: null }) } };
    await expect(assertFreshMfa(context)).resolves.toBeUndefined();
  });
  it("lança NEEDS_FRESH_MFA quando só há dispositivo confiável (aal1)", async () => {
    const context = { userId: "admin", supabase: { rpc: async () => ({ data: false, error: null }) } };
    await expect(assertFreshMfa(context)).rejects.toThrow("NEEDS_FRESH_MFA");
  });
  it("fail-closed quando a verificação do 2FA falha", async () => {
    const context = { userId: "admin", supabase: { rpc: async () => ({ data: null, error: { message: "unavailable" } }) } };
    await expect(assertFreshMfa(context)).rejects.toThrow();
  });
});

describe("private support staff access", () => {
  it.each(["admin", "moderator", "support"])("requires satisfied MFA for %s before privileged support access", async (role) => {
    let allowed = false;
    const context = { userId: "staff", supabase: { rpc: vi.fn(async (name, args) => name === "has_role" ? { data: args._role === role, error: null } : { data: allowed, error: null }) } };
    await expect(assertStaffRole(context)).rejects.toThrow();
    allowed = true;
    await expect(assertStaffRole(context)).resolves.toBeUndefined();
    expect(context.supabase.rpc).toHaveBeenCalledWith("mfa_satisfied");
  });
  it("fails closed when MFA verification is unavailable", async () => {
    const context = { userId: "staff", supabase: { rpc: async (name: string) => name === "has_role" ? { data: true } : { data: true, error: { message: "unavailable" } } } };
    await expect(assertStaffRole(context)).rejects.toThrow();
  });
  it("does not grant support access to customers with satisfied MFA", async () => {
    const context = { userId: "customer", supabase: { rpc: async (name: string) => ({ data: name === "mfa_satisfied", error: null }) } };
    await expect(assertStaffRole(context)).rejects.toThrow("Forbidden");
  });
});