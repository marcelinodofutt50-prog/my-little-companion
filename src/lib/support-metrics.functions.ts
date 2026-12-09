import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertStaff } from "@/lib/admin-helpers.server";

export type StaffMetric = {
  id: string;
  name: string;
  role: "admin" | "moderator" | "support";
  atendidos: number; // tickets assumidos (assigned_to)
  finalizados: number; // tickets encerrados por ele (closed_by)
  licencasMes: number; // licenças criadas no mês
  licencasTotal: number; // licenças criadas no total
  resolucoes: number; // fichas de resolução preenchidas
  novosClientes: number; // resoluções que viraram cliente
  totalVendido: number; // soma do que vendeu (R$) nas resoluções
};

/**
 * Desempenho por atendente: quantos tickets cada um assumiu, quantos encerrou e
 * quantas licenças criou (mês e total). Só dados operacionais da equipe — nada
 * financeiro. Liberado para staff (assertStaff).
 */
export const supportStaffMetrics = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertStaff(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: roleRows } = await supabaseAdmin
      .from("user_roles" as any)
      .select("user_id, role")
      .in("role", ["admin", "moderator", "support"]);

    // Precedência de rótulo: admin > support(Moderador) > moderator(Suporte).
    const roleOf = new Map<string, StaffMetric["role"]>();
    for (const r of (roleRows ?? []) as any[]) {
      const cur = roleOf.get(r.user_id);
      const next = r.role as StaffMetric["role"];
      const rank = (x?: string) => (x === "admin" ? 3 : x === "support" ? 2 : x === "moderator" ? 1 : 0);
      if (!cur || rank(next) > rank(cur)) roleOf.set(r.user_id, next);
    }
    const staffIds = [...roleOf.keys()];
    if (!staffIds.length) return [] as StaffMetric[];

    const { data: profs } = await supabaseAdmin
      .from("profiles")
      .select("id, email, display_name, full_name")
      .in("id", staffIds);
    const nameOf = new Map(
      (profs ?? []).map((p: any) => [p.id, p.display_name || p.full_name || p.email || "Equipe"]),
    );

    const firstOfMonth = new Date();
    firstOfMonth.setDate(1);
    firstOfMonth.setHours(0, 0, 0, 0);
    const monthIso = firstOfMonth.toISOString();

    const rows = await Promise.all(
      staffIds.map(async (id): Promise<StaffMetric> => {
        const [atendidos, finalizados, licTotal, licMes, resolucoesRes, novosRes, vendasRes] = await Promise.all([
          supabaseAdmin.from("support_threads").select("id", { count: "exact", head: true }).eq("assigned_to", id),
          supabaseAdmin.from("support_threads").select("id", { count: "exact", head: true }).eq("closed_by", id),
          supabaseAdmin.from("license_generation_logs" as any).select("id", { count: "exact", head: true }).eq("staff_id", id),
          supabaseAdmin.from("license_generation_logs" as any).select("id", { count: "exact", head: true }).eq("staff_id", id).gte("created_at", monthIso),
          // Contagens exatas (não limitadas a 1000 linhas):
          supabaseAdmin.from("support_resolutions" as any).select("id", { count: "exact", head: true }).eq("resolved_by", id),
          supabaseAdmin.from("support_resolutions" as any).select("id", { count: "exact", head: true }).eq("resolved_by", id).eq("became_customer", true),
          // Só as fichas que viraram venda (bem menos linhas) para somar o valor:
          supabaseAdmin.from("support_resolutions" as any).select("amount_bought").eq("resolved_by", id).eq("became_customer", true),
        ]);
        const novosClientes = novosRes.count ?? 0;
        const totalVendido = ((vendasRes.data ?? []) as any[]).reduce((s, f) => s + (Number(f.amount_bought) || 0), 0);
        return {
          id,
          name: nameOf.get(id) ?? "Equipe",
          role: roleOf.get(id) ?? "support",
          atendidos: atendidos.count ?? 0,
          finalizados: finalizados.count ?? 0,
          licencasTotal: licTotal.count ?? 0,
          licencasMes: licMes.count ?? 0,
          resolucoes: resolucoesRes.count ?? 0,
          novosClientes,
          totalVendido,
        };
      }),
    );

    rows.sort(
      (a, b) =>
        b.resolucoes - a.resolucoes || b.atendidos - a.atendidos || b.finalizados - a.finalizados,
    );
    return rows;
  });
