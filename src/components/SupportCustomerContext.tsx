import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useIsMobile } from "@/hooks/use-mobile";
import { adminCustomer360 } from "@/lib/admin.functions";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  IdCard,
  Copy,
  ShieldCheck,
  Wallet,
  ShoppingBag,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CalendarDays,
} from "lucide-react";
import { ToolbarGroup, toolbarItem } from "@/components/support/chat-toolbar";

const brl = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;
const dt = (v?: string | null) => (v ? new Date(v).toLocaleDateString("pt-BR") : "—");

// Cache simples por usuário para não refazer a consulta a cada troca de conversa.
const ctxCache = new Map<string, any>();

function Chip({
  icon: Icon,
  label,
  value,
  tone = "muted",
  title,
}: {
  icon: any;
  label: string;
  value: string;
  tone?: "muted" | "good" | "warn" | "bad";
  title?: string;
}) {
  const cls =
    tone === "good"
      ? "border-neon/40 bg-neon/10 text-neon"
      : tone === "warn"
        ? "border-amber-500/40 bg-amber-500/10 text-amber-500"
        : tone === "bad"
          ? "border-destructive/40 bg-destructive/10 text-destructive"
          : "border-border/50 bg-card/70 text-foreground/80";
  return (
    <span
      title={title ?? label}
      className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 shadow-sm ${cls}`}
    >
      <Icon className="h-4 w-4 shrink-0 opacity-70" />
      <span className="flex flex-col leading-tight">
        <span className="text-[9px] font-medium uppercase tracking-wider opacity-60">{label}</span>
        <span className="text-sm font-bold leading-none tabular-nums">{value}</span>
      </span>
    </span>
  );
}

export function SupportCustomerContext({
  userId,
  email,
  onOpenFicha,
}: {
  userId: string;
  email?: string | null;
  onOpenFicha: () => void;
}) {
  const load = useServerFn(adminCustomer360);
  const [data, setData] = useState<any>(() => ctxCache.get(userId) ?? null);
  const [loading, setLoading] = useState(!ctxCache.has(userId));
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(true);

  // Ao abrir um ticket, o contexto aparece por ~10s e depois minimiza sozinho,
  // pra dar espaço às mensagens sem esconder a info logo de cara. No celular já
  // começa recolhido. Se o atendente mexer no toggle, respeita a escolha dele.
  const isMobile = useIsMobile();
  const userToggledRef = useRef(false);
  useEffect(() => {
    userToggledRef.current = false;
    if (isMobile) {
      setOpen(false);
      return;
    }
    setOpen(true);
    const t = window.setTimeout(() => {
      if (!userToggledRef.current) setOpen(false);
    }, 10000);
    return () => window.clearTimeout(t);
  }, [userId, isMobile]);

  const fetchData = async (force = false) => {
    if (!force && ctxCache.has(userId)) {
      setData(ctxCache.get(userId));
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const r: any = await load({ data: { userId } });
      ctxCache.set(userId, r);
      setData(r);
    } catch (e: any) {
      setError(e?.message || "falha ao carregar contexto");
    } finally {
      setLoading(false);
    }
  };

  // Só busca o perfil-360 (pesado: ~16 consultas) quando a ficha está aberta ou
  // já em cache. Recolhida, o ticket abre na hora — a ficha carrega ao expandir.
  useEffect(() => {
    setData(ctxCache.get(userId) ?? null);
    if (open || ctxCache.has(userId)) void fetchData();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, open]);

  const licenses: any[] = data?.licenses ?? [];
  const activeLicenses = licenses.filter(
    (l) => !l.revoked && !l.disabled_at && (!l.expires_at || new Date(l.expires_at) > new Date()),
  );
  const nextExpiry = activeLicenses
    .map((l) => l.expires_at)
    .filter(Boolean)
    .sort()[0] as string | undefined;
  const openRefunds = (data?.refunds ?? []).filter(
    (r: any) => r.status === "pending" || r.status === "approved",
  ).length;
  const hasTrialOnly = licenses.length > 0 && activeLicenses.every((l) => l.is_trial);

  const summaryText = data
    ? [
        `Cliente: ${data.profile?.display_name || data.profile?.full_name || "—"} <${data.profile?.email ?? email ?? "—"}>`,
        `Desde: ${dt(data.summary?.firstSeen)} · Pedidos pagos: ${data.summary?.paidOrdersCount ?? 0}/${data.summary?.ordersCount ?? 0} · Gasto: ${brl(data.summary?.totalSpent ?? 0)}`,
        `Licenças ativas: ${activeLicenses.length}${nextExpiry ? ` (próxima vence ${dt(nextExpiry)})` : ""}`,
        activeLicenses
          .map((l) => `  - ${l.yaarsa_email} · ${l.plan_slug} · ${l.panel} · vence ${dt(l.expires_at)}`)
          .join("\n"),
        `Cashback: ${brl(data.summary?.cashbackBalance ?? 0)} · Tickets abertos: ${data.summary?.openThreads ?? 0} · Reembolsos em aberto: ${openRefunds}`,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  return (
    <div className="flex flex-col gap-2 border-b border-border/40 bg-gradient-to-b from-background/30 to-background/10 px-3 py-2.5 sm:px-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => { userToggledRef.current = true; setOpen((o) => !o); }}
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-[9px] uppercase tracking-wider text-muted-foreground hover:text-foreground"
        >
          {open ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          contexto do cliente
        </button>
        {open && data && (
          <ToolbarGroup label="Ações da ficha do cliente">
            <Button size="sm" variant="ghost" onClick={onOpenFicha} className={toolbarItem}>
              <IdCard className="h-3 w-3" /> ficha
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!data}
              onClick={() => {
                navigator.clipboard.writeText(summaryText);
                toast.success("Resumo copiado para repasse");
              }}
              className={toolbarItem}
            >
              <Copy className="h-3 w-3" /> copiar ficha
            </Button>
          </ToolbarGroup>
        )}
      </div>

        {open && (
          <div className="flex flex-wrap items-center gap-2">
            {loading && !data && (
              <span className="font-mono text-[10px] text-muted-foreground">carregando ficha...</span>
            )}
            {error && !data && (
              <span className="font-mono text-[10px] text-destructive">{error}</span>
            )}
            {data && (
              <>
                <Chip
                  icon={ShieldCheck}
                  label="licenças"
                  value={String(activeLicenses.length)}
                  tone={activeLicenses.length > 0 ? "good" : "warn"}
                  title={
                    activeLicenses.length
                      ? activeLicenses
                          .map((l) => `${l.yaarsa_email} · ${l.plan_slug} · vence ${dt(l.expires_at)}`)
                          .join("\n")
                      : "Sem licença ativa"
                  }
                />
                {nextExpiry && (
                  <Chip
                    icon={ShieldCheck}
                    label="vence"
                    value={dt(nextExpiry)}
                    tone={
                      new Date(nextExpiry).getTime() - Date.now() < 3 * 86400000 ? "warn" : "muted"
                    }
                  />
                )}
                <Chip
                  icon={ShoppingBag}
                  label="pagos"
                  value={String(data.summary?.paidOrdersCount ?? 0)}
                  tone={(data.summary?.paidOrdersCount ?? 0) > 0 ? "good" : "muted"}
                />
                <Chip icon={Wallet} label="gasto" value={brl(data.summary?.totalSpent ?? 0)} />
                {(data.summary?.cashbackBalance ?? 0) > 0 && (
                  <Chip icon={Wallet} label="cashback" value={brl(data.summary.cashbackBalance)} />
                )}
                {openRefunds > 0 && (
                  <Chip
                    icon={AlertTriangle}
                    label="reembolso"
                    value={String(openRefunds)}
                    tone="bad"
                  />
                )}
                {hasTrialOnly && activeLicenses.length > 0 && (
                  <Chip icon={AlertTriangle} label="somente" value="trial" tone="warn" />
                )}
                <Chip
                  icon={CalendarDays}
                  label="cliente desde"
                  value={dt(data.summary?.firstSeen)}
                />
              </>
            )}

          </div>
        )}
    </div>
  );
}
