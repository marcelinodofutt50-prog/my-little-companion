import { afterEach, describe, expect, it, vi } from "vitest";
import { alignServerBackendEnv } from "../lib/backend-env.server";

afterEach(() => vi.unstubAllEnvs());

describe("managed Cloud bindings", () => {
  it("keeps managed credentials when legacy FILES settings are present", () => {
    vi.stubEnv("SUPABASE_URL", "https://managed.example.test");
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", "public-managed-fixture");
    alignServerBackendEnv({
      FILES_SUPABASE_URL: "https://external.example.test",
      FILES_SUPABASE_PUBLISHABLE_KEY: "public-external-fixture",
    });
    expect(process.env["SUPABASE_URL"]).toBe("https://managed.example.test");
    expect(process.env["SUPABASE_PUBLISHABLE_KEY"]).toBe("public-managed-fixture");
  });
  it("accepts fresh managed bindings on every request", () => {
    vi.stubEnv("SUPABASE_URL", "https://initial.example.test");
    alignServerBackendEnv({ SUPABASE_URL: "https://first.example.test" });
    expect(process.env["SUPABASE_URL"]).toBe("https://first.example.test");
    alignServerBackendEnv({ SUPABASE_URL: "https://second.example.test" });
    expect(process.env["SUPABASE_URL"]).toBe("https://second.example.test");
  });
  it("does not replace server configuration with browser proxy settings", () => {
    vi.stubEnv("SUPABASE_URL", "https://managed.example.test");
    alignServerBackendEnv({ VITE_SUPABASE_URL: "https://preview.example.test" });
    expect(process.env["SUPABASE_URL"]).toBe("https://managed.example.test");
  });
  it("ignores missing and empty bindings", () => {
    vi.stubEnv("SUPABASE_URL", "https://managed.example.test");
    alignServerBackendEnv();
    alignServerBackendEnv({ SUPABASE_URL: "" });
    expect(process.env["SUPABASE_URL"]).toBe("https://managed.example.test");
  });
});