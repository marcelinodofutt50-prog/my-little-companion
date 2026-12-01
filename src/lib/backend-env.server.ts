/** Copy managed hosting bindings only; never redirect Cloud to an external project.
 * Browser and server URLs may intentionally differ when preview uses a proxy.
 */
export function alignServerBackendEnv(runtimeEnv?: Record<string, unknown>): void {
  if (typeof process === "undefined" || !process.env) return;
  for (const name of [
    "SUPABASE_URL",
    "SUPABASE_PUBLISHABLE_KEY",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_PROJECT_ID",
  ]) {
    const value = runtimeEnv?.[name];
    if (typeof value === "string" && value.length > 0) {
      process.env[name] = value;
    }
  }
}