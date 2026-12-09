import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Limite de desconto do suporte por plano.
 *
 * O preço cheio mora na tabela `plans`. O preço MÍNIMO que o suporte pode
 * fechar (o "piso") fica em app_settings sob a chave `plan_price_floors`,
 * como um mapa { slug: valorMinimo }. Assim não precisa alterar schema.
 *
 * - listPlanPricing: qualquer staff lê (pra saber até quanto pode dar desconto).
 * - setPlanFloor: só admin grava, e valida que o piso não passa do preço cheio.
 */
const FLOORS_KEY = "plan_price_floors";

export type PlanPricing = {
  slug: string;
  name: string;
  price_brl: number;
  min_price: number; // piso: >= 0 e <= price_brl (default = price_brl, ou seja, sem desconto)
  max_discount: number; // price_brl - min_price
};

export const listPlanPricing = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { assertStaff } = await import("@/lib/admin-helpers.server");
    await assertStaff(context);
    const { getSetting } = await import("@/lib/app-settings.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const [plansRes, floors] = await Promise.all([
      supabaseAdmin
        .from("plans")
        .select("slug, name, price_brl, sort_order")
        .eq("active", true)
        .order("sort_order", { ascending: true }),
      getSetting<Record<string, number>>(FLOORS_KEY),
    ]);

    const map = floors ?? {};
    const rows: PlanPricing[] = (plansRes.data ?? []).map((p: any) => {
      const price = Number(p.price_brl) || 0;
      let min = map[p.slug];
      // Piso inválido/ausente = sem desconto (mínimo igual ao cheio).
      if (typeof min !== "number" || !Number.isFinite(min) || min < 0 || min > price) min = price;
      return {
        slug: p.slug,
        name: p.name,
        price_brl: price,
        min_price: min,
        max_discount: Math.max(0, price - min),
      };
    });
    return rows;
  });

export const setPlanFloor = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((v: unknown) =>
    z
      .object({
        slug: z.string().trim().min(1).max(80),
        minPrice: z.number().finite().min(0).max(1_000_000),
      })
      .parse(v),
  )
  .handler(async ({ data, context }) => {
    const { assertAdminRole } = await import("@/lib/roles.server");
    await assertAdminRole(context);
    const { getSetting, setSetting } = await import("@/lib/app-settings.server");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: plan } = await supabaseAdmin
      .from("plans")
      .select("price_brl")
      .eq("slug", data.slug)
      .maybeSingle();
    if (!plan) throw new Error("Plano não encontrado.");
    const price = Number((plan as any).price_brl) || 0;
    if (data.minPrice > price) {
      throw new Error(
        `O mínimo não pode passar do preço cheio (${price.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}).`,
      );
    }

    const current = (await getSetting<Record<string, number>>(FLOORS_KEY, true)) ?? {};
    const next = { ...current, [data.slug]: data.minPrice };
    await setSetting(FLOORS_KEY, next, context.userId ?? null);

    return {
      ok: true,
      slug: data.slug,
      minPrice: data.minPrice,
      maxDiscount: Math.max(0, price - data.minPrice),
    };
  });
