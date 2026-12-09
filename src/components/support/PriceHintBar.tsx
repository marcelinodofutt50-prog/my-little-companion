import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Tag, X, Loader2 } from "lucide-react";
import { listPlanPricing, type PlanPricing } from "@/lib/plan-pricing.functions";
import { formatBrl } from "@/lib/plans";

// Cache simples na memória do módulo: os pisos mudam raramente, então não
// precisamos recarregar a cada ticket aberto.
let cache: PlanPricing[] | null = null;

/**
 * Faixa discreta para o atendente: aparece quando o cliente fala de preço e
 * mostra, por plano, o mínimo que ele pode fechar (o "piso") e o preço cheio.
 * Assim ele não precisa trocar de aba nem perguntar ao dono.
 */
export function PriceHintBar() {
  const fn = useServerFn(listPlanPricing);
  const [rows, setRows] = useState<PlanPricing[] | null>(cache);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    if (cache) return;
    fn()
      .then((r) => {
        cache = r;
        setRows(r);
      })
      .catch(() => {});
  }, [fn]);

  if (hidden) {
    return (
      <button
        type="button"
        onClick={() => setHidden(false)}
        className="flex w-full items-center gap-1 border-b border-border/40 bg-amber-500/5 px-3 py-1 font-mono text-[10px] uppercase tracking-wider text-amber-400 hover:bg-amber-500/10"
      >
        <Tag className="h-3 w-3" /> ver desconto permitido
      </button>
    );
  }

  return (
    <div className="flex items-start gap-2 border-b border-amber-500/20 bg-amber-500/5 px-3 py-2">
      <Tag className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
      <div className="min-w-0 flex-1">
        <div className="mb-1 flex items-center gap-2">
          <span className="font-mono text-[9px] uppercase tracking-widest text-amber-400">
            Desconto permitido
          </span>
          {!rows && <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />}
        </div>
        {rows && rows.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {rows.map((r) => (
              <span
                key={r.slug}
                className="rounded-md border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] leading-tight"
                title={r.max_discount > 0 ? `Desconto máx. ${formatBrl(r.max_discount)}` : "Sem desconto"}
              >
                <span className="text-foreground">{r.name}:</span>{" "}
                <span className="tabular-nums font-semibold text-emerald-400">mín {formatBrl(r.min_price)}</span>{" "}
                <span className="tabular-nums text-muted-foreground">(cheio {formatBrl(r.price_brl)})</span>
              </span>
            ))}
          </div>
        )}
        {rows && rows.length === 0 && (
          <span className="text-[11px] text-muted-foreground">Nenhum piso configurado ainda.</span>
        )}
      </div>
      <button
        type="button"
        onClick={() => setHidden(true)}
        className="shrink-0 text-muted-foreground hover:text-foreground"
        title="Esconder"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
