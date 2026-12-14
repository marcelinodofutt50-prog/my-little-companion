import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Escolha do servidor dos próximos testes grátis, exposta à EQUIPE (assertStaff)
 * dentro da caixinha de mod do suporte. Mesma lógica das funções de admin
 * (adminGetTrialPanel / adminSetTrialPanel) — não reimplementa nada: lê e grava
 * a mesma configuração (app_settings: trial_panel) que o generateTrial consulta.
 *
 * É uma configuração GLOBAL: vale para TODOS os próximos trials, não por cliente.
 */

/** Painel escolhido + painel efetivo + quais servidores estão disponíveis. */
export const staffGetTrialPanel = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { assertStaff } = await import("@/lib/admin-helpers.server");
    await assertStaff(context);
    const { getTrialPanelChoice } = await import("@/lib/app-settings.server");
    const { hasPanelServer, isPanelUsable, refreshPanelOverrides, resolveTrialPanel } =
      await import("@/lib/yaarsa.server");
    const ok = (p: "v455" | "v457" | "v46") => hasPanelServer(p) || isPanelUsable(p);
    await refreshPanelOverrides(true);
    const choice = await getTrialPanelChoice(true);
    return {
      choice,
      effective: await resolveTrialPanel(),
      available: { v455: ok("v455"), v457: ok("v457"), v46: ok("v46") },
    };
  });

/** Define em qual servidor os próximos testes grátis serão criados. */
export const staffSetTrialPanel = createServerFn({ method: "POST" })
  .validator((d: unknown) => z.object({ panel: z.enum(["auto", "v455", "v457", "v46"]) }).parse(d))
  .middleware([requireSupabaseAuth])
  .handler(async ({ data, context }) => {
    const { assertStaff } = await import("@/lib/admin-helpers.server");
    await assertStaff(context);
    const { hasPanelServer, isPanelUsable, refreshPanelOverrides, resolveTrialPanel, panelBaseUrl } =
      await import("@/lib/yaarsa.server");
    await refreshPanelOverrides(true);
    if (data.panel !== "auto" && !hasPanelServer(data.panel) && !isPanelUsable(data.panel)) {
      return { ok: false as const, message: "Esse servidor ainda não tem endereço configurado." };
    }
    const { setSetting, TRIAL_PANEL_KEY, getTrialPanelChoice, invalidateSetting } =
      await import("@/lib/app-settings.server");
    await setSetting(TRIAL_PANEL_KEY, data.panel, context.userId);
    invalidateSetting(TRIAL_PANEL_KEY);
    const saved = await getTrialPanelChoice(true);
    if (saved !== data.panel) {
      return { ok: false as const, message: "A escolha não ficou gravada. Tente de novo." };
    }
    const effective = await resolveTrialPanel();
    try {
      const { logPanelEvent } = await import("@/lib/panel-servers.server");
      await logPanelEvent({
        panel: effective,
        action: "trial_panel_definido",
        outcome: "ok",
        message: `Próximos testes grátis passam a ser criados no ${effective} (definido pela equipe).`,
        actorEmail: (context.claims?.email as string | undefined) ?? null,
        baseUrl: panelBaseUrl(effective),
      });
    } catch {
      /* log é best-effort */
    }
    return { ok: true as const, choice: data.panel, effective };
  });
