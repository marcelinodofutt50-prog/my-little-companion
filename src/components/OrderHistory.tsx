import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, PackageCheck, RotateCcw, AlertTriangle, Gift, Receipt, Search, X, Clock, Copy, Check, ChevronDown } from "lucide-react";
import { listMyOrders, type MyOrder } from "@/lib/orders.functions";
import { Button } from "@/components/ui/button";
import { PurchaseReceiptForm } from '@/components/PurchaseReceiptForm';
import { normalizeOrderStage } from "@/lib/order-read";

const STAGE_META: Record<string, { label: string; cls: string; icon: typeof PackageCheck }> = {
  delivered: { label: "entregue", cls: "border-neon/40 bg-neon/10 text-neon", icon: PackageCheck },
  paid: { label: "pago · entrega pendente", cls: "border-amber/40 bg-amber/10 text-amber-400", icon: Clock },
  refunded: { label: "reembolsado", cls: "border-violet/40 bg-violet/10 text-violet", icon: RotateCcw },
  failed: { label: "falhou", cls: "border-danger/40 bg-danger/10 text-danger", icon: AlertTriangle },
  pending: { label: "pendente", cls: "border-amber/40 bg-amber/10 text-amber-400", icon: Clock },
  processing: { label: "processando", cls: "border-cyan/40 bg-cyan/10 text-cyan", icon: Clock },
};

function fmt(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("pt-BR") : "—";
}

/** Data curta (sem hora) para a linha do pedido. */
function fmtShort(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit", year: "2-digit" }) : "—";
}

function brl(n: number) {
  return `R$ ${n.toFixed(2).replace(".", ",")}`;
}

type StageFilter = "all" | "andamento" | "delivered" | "refunded" | "failed";
type PeriodFilter = "all" | "7d" | "30d" | "90d" | "year";

const STAGE_TABS: { key: StageFilter; label: string }[] = [
  { key: "all", label: "todos" },
  { key: "andamento", label: "andamento" },
  { key: "delivered", label: "entregues" },
  { key: "refunded", label: "reembolsados" },
  { key: "failed", label: "falhas" },
];

const PERIOD_TABS: { key: PeriodFilter; label: string; days: number | null }[] = [
  { key: "all", label: "todo período", days: null },
  { key: "7d", label: "7 dias", days: 7 },
  { key: "30d", label: "30 dias", days: 30 },
  { key: "90d", label: "90 dias", days: 90 },
  { key: "year", label: "12 meses", days: 365 },
];

const PAGE_SIZE = 6;

/** Histórico de todos os pedidos (concluídos e em andamento). */
export function OrderHistory() {
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  const [q, setQ] = useState("");
  const [stage, setStage] = useState<StageFilter>("all");
  const [period, setPeriod] = useState<PeriodFilter>("all");
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [visible, setVisible] = useState(PAGE_SIZE);
  const fetchFn = useServerFn(listMyOrders);

  useEffect(() => {
    let active = true;
    setError(null);
    fetchFn()
      .then((r) => { if (active) setOrders(r as MyOrder[]); })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : "Não foi possível carregar seu histórico de pedidos.");
      });
    return () => { active = false; };
  }, [fetchFn, reload]);

  // Qualquer mudança de filtro/busca volta a lista pro topo.
  useEffect(() => { setVisible(PAGE_SIZE); }, [q, stage, period]);

  const list = useMemo(() => {
    if (!orders) return [];
    const raw = q.trim().toLowerCase();
    const term = raw.replace(/^#/, "").replace(/\s+/g, "");
    const days = PERIOD_TABS.find((p) => p.key === period)?.days ?? null;
    const cutoff = days ? Date.now() - days * 86400000 : null;

    const matches = (o: MyOrder) => {
      if (!term) return true;
      const id = o.id.toLowerCase();
      if (id.includes(term) || id.replace(/-/g, "").includes(term.replace(/-/g, ""))) return true;
      return (o.plan_name ?? o.plan_slug).toLowerCase().includes(raw);
    };

    return orders.filter((o) => {
      if (stage !== "all") {
        if (stage === "andamento") {
          if (o.stage === "delivered" || o.stage === "refunded" || o.stage === "failed") return false;
        } else if (o.stage !== stage) {
          return false;
        }
      }
      if (cutoff && new Date(o.created_at).getTime() < cutoff) return false;
      return matches(o);
    });
  }, [orders, q, stage, period]);

  if (error && orders === null) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/40 p-4 text-sm text-danger">
        <span>{error}</span>
        <Button size="sm" variant="outline" onClick={() => setReload((value) => value + 1)}>Tentar novamente</Button>
      </div>
    );
  }

  if (orders === null) {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-border/40 p-6 font-mono text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> carregando histórico…
      </div>
    );
  }

  const done = orders.filter((o) => o.stage === "delivered" || o.stage === "refunded" || o.stage === "failed");
  const delivered = done.filter((o) => o.stage === "delivered");
  const totalPago = delivered.reduce((s, o) => s + o.amount, 0);

  const filtersOn = stage !== "all" || period !== "all" || q.trim().length > 0;
  const shown = list.slice(0, visible);
  const remaining = list.length - shown.length;

  const clearFilters = () => { setStage("all"); setPeriod("all"); setQ(""); };

  return (
    <div className="space-y-4">
      {/* Resumo */}
      <div className="grid grid-cols-3 gap-2">
        <Stat label="Pedidos" value={String(orders.length)} />
        <Stat label="Investido" value={brl(totalPago)} />
        <Stat label="Entregues" value={String(delivered.length)} />
      </div>

      {/* Busca + filtros juntos, numa barra só */}
      <div className="space-y-2 rounded-xl border border-border/40 bg-background/40 p-2.5">
        <div className="flex items-center gap-2 rounded-lg bg-background/60 px-3 py-2">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="buscar por nº do pedido (ex: #a1b2c3) ou plano"
            className="w-full bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground/60"
          />
          {q && (
            <button onClick={() => setQ("")} className="shrink-0 text-muted-foreground transition-colors hover:text-foreground" aria-label="limpar busca">
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1">
          {STAGE_TABS.map((o) => (
            <Pill key={o.key} active={stage === o.key} onClick={() => setStage(o.key)}>{o.label}</Pill>
          ))}
          <span className="mx-0.5 w-px self-stretch bg-border/50" aria-hidden />
          {PERIOD_TABS.map((o) => (
            <Pill key={o.key} active={period === o.key} onClick={() => setPeriod(o.key)}>{o.label}</Pill>
          ))}
        </div>

        <div className="flex items-center justify-between px-0.5 font-mono text-[10px] text-muted-foreground">
          <span>{list.length} de {orders.length} pedido{orders.length === 1 ? "" : "s"}</span>
          {filtersOn && (
            <button
              onClick={clearFilters}
              className="flex items-center gap-1 uppercase tracking-wider transition-colors hover:text-foreground"
            >
              <X className="h-3 w-3" /> limpar
            </button>
          )}
        </div>
      </div>

      {/* Lista */}
      {list.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border/50 p-8 text-center">
          <Receipt className="mx-auto h-6 w-6 text-muted-foreground/60" />
          <p className="mt-2 font-mono text-xs text-muted-foreground">
            Nenhum pedido encontrado neste filtro. Assim que uma compra for iniciada, ela aparece aqui.
          </p>
        </div>
      ) : (
        <>
          <div className="divide-y divide-border/40 overflow-hidden rounded-xl border border-border/40 bg-card/30">
            {shown.map((o) => (
              <OrderRow key={o.id} order={o} />
            ))}
          </div>

          {remaining > 0 ? (
            <button
              onClick={() => setVisible((v) => v + PAGE_SIZE)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-border/40 bg-background/40 py-2.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground transition-colors hover:border-neon/40 hover:text-foreground"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              ver mais {remaining} pedido{remaining === 1 ? "" : "s"}
            </button>
          ) : visible > PAGE_SIZE ? (
            <button
              onClick={() => setVisible(PAGE_SIZE)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-border/40 bg-background/40 py-2.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground transition-colors hover:border-border hover:text-foreground"
            >
              <ChevronDown className="h-3.5 w-3.5 rotate-180" />
              recolher
            </button>
          ) : null}
        </>
      )}
    </div>
  );
}

function OrderRow({ order: o }: { order: MyOrder }) {
  const meta = STAGE_META[normalizeOrderStage(o.stage, STAGE_META)];
  const Icon = meta.icon;
  const [copied, setCopied] = useState(false);
  const [showReceipt, setShowReceipt] = useState(false);
  const canReceipt = o.paid_at || ["paid", "processing", "delivered", "refunded"].includes(o.stage);

  const copy = () => {
    navigator.clipboard.writeText(
      `Pedido ${o.id}\nPlano: ${o.plan_name ?? o.plan_slug}\nValor: ${brl(o.amount)}\nStatus: ${meta.label}\nData: ${fmt(o.created_at)}`,
    );
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="px-3 py-2.5 transition-colors hover:bg-background/30">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className={`flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider ${meta.cls}`}>
              <Icon className="h-2.5 w-2.5" /> {meta.label}
            </span>
            {o.is_gift && (
              <span className="flex shrink-0 items-center gap-1 rounded border border-cyan/40 bg-cyan/10 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-cyan">
                <Gift className="h-2.5 w-2.5" /> presente
              </span>
            )}
            <span className="truncate text-sm font-medium">{o.plan_name ?? o.plan_slug}</span>
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
            #{o.id.slice(0, 8)} · {fmtShort(o.created_at)}
            {o.delivered_at ? ` · entregue ${fmtShort(o.delivered_at)}` : ""}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="text-right font-mono text-sm font-semibold text-foreground">{brl(o.amount)}</div>
          <button
            onClick={copy}
            title="Copiar dados do pedido"
            className="flex h-7 w-7 items-center justify-center rounded-lg border border-border/40 text-muted-foreground transition-colors hover:border-neon/40 hover:text-foreground"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-neon" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          {canReceipt && (
            <button
              onClick={() => setShowReceipt((v) => !v)}
              className={`flex h-7 items-center gap-1 rounded-lg border px-2 font-mono text-[10px] uppercase tracking-wider transition-colors ${
                showReceipt
                  ? "border-neon/50 bg-neon/10 text-neon"
                  : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
              }`}
            >
              <Receipt className="h-3.5 w-3.5" /> comprovante
            </button>
          )}
        </div>
      </div>

      {canReceipt && showReceipt && (
        <div className="mt-2 border-t border-border/40 pt-2">
          <PurchaseReceiptForm orderId={o.id} compact />
        </div>
      )}
    </div>
  );
}

function Pill({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      className={`rounded-full border px-2.5 py-1 font-mono text-[10px] transition-colors ${
        active
          ? "border-neon/50 bg-neon/10 text-neon"
          : "border-border/40 text-muted-foreground hover:border-border hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border/40 bg-card/40 p-3 text-center">
      <div className="font-mono text-[9px] uppercase tracking-[0.2em] text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-base font-semibold text-foreground sm:text-lg">{value}</div>
    </div>
  );
}
