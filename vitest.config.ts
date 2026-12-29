import { defineConfig, configDefaults } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

/**
 * Auditorias de produção: baterias que fazem requisições reais à produção
 * (Supabase/site no ar) pela rede. Não têm como passar no CI, que roda sem
 * rede nem credenciais de produção — lá elas quebram com "fetch failed".
 * Por isso ficam FORA do run padrão (CI a cada commit) e só rodam quando a
 * flag RUN_PROD_AUDIT está ligada, com rede disponível:
 *
 *   RUN_PROD_AUDIT=1 bun run test        (suíte inteira, incluindo auditorias)
 *   bun run test:prod-audit              (atalho equivalente)
 */
const PROD_AUDIT_TESTS = [
  "src/tests/business-audit.test.ts",
  "src/tests/final-prod-audit-v41.test.ts",
  "src/tests/full-prod-audit.test.ts",
  "src/tests/post-login-verification.test.ts",
  "src/tests/privilege-escalation-e2e.test.ts",
  "src/tests/prod-e2e-security.test.ts",
  "src/tests/real-functional-audit.test.ts",
  "src/tests/shadow-core-regression.test.ts",
  "src/tests/shadow-e2e-flow.test.ts",
  "src/tests/shadow-lifecycle.test.ts",
  "src/tests/shadow-prod-readiness.test.ts",
  "src/tests/shadow-prod-stability.test.ts",
  "src/tests/shadow-support-e2e.test.ts",
  "src/tests/target-prod-validation.test.ts",
];

export default defineConfig({
  plugins: [tsconfigPaths()],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    exclude: [
      ...configDefaults.exclude,
      ...(process.env.RUN_PROD_AUDIT ? [] : PROD_AUDIT_TESTS),
    ],
  },
});
