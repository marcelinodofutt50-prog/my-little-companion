import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ assertStaff: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => {
    const builder = {
      middleware: () => builder,
      inputValidator: () => builder,
      handler: (handler: unknown) => handler,
    };
    return builder;
  },
}));
vi.mock("@/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("@/lib/admin-helpers.server", () => ({ assertStaff: state.assertStaff }));

import { adminGetGangstarAccess, adminSetGangstarAccess, myGangstarAccess } from "../gangstar.functions";

type Handler = (input: { context: object; data: { userId: string; enabled: boolean } }) => Promise<unknown>;
const input = { context: {}, data: { userId: "00000000-0000-4000-8000-000000000001", enabled: true } };
beforeEach(() => state.assertStaff.mockReset());

describe("unavailable product access stays fail-closed", () => {
  it("does not grant customer access", async () => {
    await expect((myGangstarAccess as unknown as Handler)(input)).resolves.toEqual({ hasAccess: false });
  });
  it("does not grant access through staff reads", async () => {
    await expect((adminGetGangstarAccess as unknown as Handler)(input)).resolves.toEqual({ hasAccess: false });
    expect(state.assertStaff).toHaveBeenCalledWith(input.context);
  });
  it("rejects enabling access even for staff", async () => {
    await expect((adminSetGangstarAccess as unknown as Handler)(input)).rejects.toThrow();
    expect(state.assertStaff).toHaveBeenCalledWith(input.context);
  });
});