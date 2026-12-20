import { useEffect, useMemo, useState } from "react";
import { supportErrorMessage } from "@/lib/support-error";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Tag, Check, Info } from "lucide-react";
import { toast } from "sonner";
import { listPlanPricing, setPlanFloor, type PlanPricing } from "@/lib/plan-pricing.functions";
import { fetchMyRole } from "@/lib/roles";
import { formatBrl } from "@/lib/plans";

function parseBrl(v: string): number | null {
  const n = Number(v.replace(/\s|R\$/g, "").replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

export function PlanPricingPanel() {
  const listFn = useServerFn(listPlanPricing);
  const saveFn = useServerFn(setPlanFloor);

  const [rows, setRows] = useState<PlanPricing[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [savingSlug, setSavingSlug] = useState<string | null>(null);

  const load = async () => {
    try {
      const r = await listFn();
      setRows(r);
      setErr(null);
    } catch (e: any) {
      setErr(supportErrorMessage(e, "Não foi possível carregar os preços."));
    }
  };

  useEffect(() => {
    load();
    fetchMyRole().then((role) => setIsAdmin(role === "admin")).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async (row: PlanPricing) => {
    const raw = drafts[row.slug] ?? String(row.min_price);
    const parsed = parseBrl(raw);
    if (parsed === null || parsed < 0) return toast.error("Valor inválido.");
    if (parsed > row.price_brl) return toast.error(`O mínimo não pode passar de ${formatBrl(row.price_brl)}.`);
    setSavingSlug(row.slug);
    try {
      await saveFn({ data: { slug: row.slug, minPrice: parsed } });
      setRows((prev) =>
        (prev ?? []).map((p) =>
          p.slug === row.slug ? { ...p, min_price: parsed, max_discount: Math.max(0, p.price_brl - parsed) } : p,
        ),
      );
      setDrafts((d) => { const n = { ...d }; delete n[row.slug]; return n; });
      toast.success(`Mínimo de "${row.name}" salvo: ${formatBrl(parsed)}.`);
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Falha ao salvar."));
    } finally {
      setSavingSlug(null);
    }
  };

  const content = useMemo(() => {
    if (err) return <div className="rounded-xl border border-destructive/50 p-4 text-sm text-destructive">{err}</div>;
    if (!rows)
      return (
        <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Carregando tabela de preços…
        </div>
      );
    if (!rows.length)
      return <div className="rounded-xl border border-border/60 bg-card/60 p-4 text-sm text-muted-foreground">Nenhum plano ativo.</div>;

    return (
      <div className="space-y-2">
        {/* Cabeçalho (desktop) */}
        <div className="hidden grid-cols-[1fr_auto_auto_auto] gap-3 px-3 text-[10px] uppercase tracking-wider text-muted-foreground md:grid">
          <span>Plano</span>
          <span className="w-28 text-right">Preço cheio</span>
          <span className="w-36 text-right">Mínimo (piso)</span>
          <span className="w-28 text-right">Desconto máx.</span>
        </div>

        {rows.map((r) => {
          const noDiscount = r.max_discount <= 0;
          return (
            <div
              key={r.slug}
              className="grid grid-cols-2 items-center gap-2 rounded-xl border border-border/60 bg-card/60 p-3 md:grid-cols-[1fr_auto_auto_auto] md:gap-3"
            >
              <div className="col-span-2 flex items-center gap-2 md:col-span-1">
                <Tag className="h-4 w-4 shrink-0 text-primary" />
                <span className="truncate text-sm font-medium text-foreground">{r.name}</span>
              </div>

              <div className="flex items-center justify-between md:w-28 md:justify-end">
                <span className="text-[10px] uppercase text-muted-foreground md:hidden">Cheio</span>
                <span className="tabular-nums text-sm text-foreground">{formatBrl(r.price_brl)}</span>
              </div>

              <div className="flex items-center justify-between gap-2 md:w-36 md:justify-end">
                <span className="text-[10px] uppercase text-muted-foreground md:hidden">Mínimo</span>
                {isAdmin ? (
                  <div className="flex items-center gap-1">
                    <input
                      inputMode="decimal"
                      value={drafts[r.slug] ?? String(r.min_price).replace(".", ",")}
                      onChange={(e) => setDrafts((d) => ({ ...d, [r.slug]: e.target.value }))}
                      onKeyDown={(e) => { if (e.key === "Enter") save(r); }}
                      className="w-24 rounded-md border border-border bg-background px-2 py-1 text-right text-sm tabular-nums outline-none focus:border-primary"
                    />
                    <button
                      type="button"
                      onClick={() => save(r)}
                      disabled={savingSlug === r.slug}
                      className="flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground disabled:opacity-50"
                      title="Salvar mínimo"
                    >
                      {savingSlug === r.slug ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                ) : (
                  <span className={`tabular-nums text-sm font-semibold ${noDiscount ? "text-muted-foreground" : "text-emerald-400"}`}>
                    {formatBrl(r.min_price)}
                  </span>
                )}
              </div>

              <div className="flex items-center justify-between md:w-28 md:justify-end">
                <span className="text-[10px] uppercase text-muted-foreground md:hidden">Desc. máx.</span>
                <span className={`tabular-nums text-sm ${noDiscount ? "text-muted-foreground" : "text-amber-400"}`}>
                  {noDiscount ? "—" : `-${formatBrl(r.max_discount)}`}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  }, [rows, err, isAdmin, drafts, savingSlug]);

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2 rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
        <span>
          <b className="text-foreground">Até quanto o suporte pode fechar.</b> O <b>mínimo</b> é o menor valor permitido
          por plano — não precisa perguntar. {isAdmin ? "Você (admin) edita o mínimo direto na tabela." : "Só o admin altera esses valores."}
        </span>
      </div>
      {content}
    </div>
  );
}
