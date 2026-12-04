import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import {
  Loader2,
  Clock,
  Inbox,
  CheckCircle2,
  EyeOff,
  Download,
  Sparkles,
  Users,
  KeyRound,
  Gauge,
  RefreshCw,
} from "lucide-react";
import { adminSupportStats } from "@/lib/support-admin.functions";
import { getMyQuota, type QuotaInfo } from "@/lib/support-quotas.functions";
import { moderatorCounts } from "@/lib/moderator-overview.functions";
import {
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
  ChartLegend,
  ChartLegendContent,
} from "@/components/ui/chart";

type SupportStats = Awaited<ReturnType<typeof adminSupportStats>>;
type Counts = Awaited<ReturnType<typeof moderatorCounts>>;

type Accent = "cyan" | "amber" | "emerald" | "violet" | "primary";

const ACCENT: Record<Accent, { text: string; ring: string; bar: string }> = {
  cyan: { text: "text-cyan-400", ring: "ring-cyan-400/20", bar: "from-cyan-500/30" },
  amber: { text: "text-amber-400", ring: "ring-amber-400/20", bar: "from-amber-500/30" },
  emerald: { text: "text-emerald-400", ring: "ring-emerald-400/20", bar: "from-emerald-500/30" },
  violet: { text: "text-violet-400", ring: "ring-violet-400/20", bar: "from-violet-500/30" },
  primary: { text: "text-primary", ring: "ring-primary/20", bar: "from-primary/30" },
};

function StatCard({
  icon: Icon,
  label,
  value,
  hint,
  accent = "primary",
  pulse = false,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  hint?: string;
  accent?: Accent;
  pulse?: boolean;
}) {
  const a = ACCENT[accent];
  return (
    <div className={`relative overflow-hidden rounded-2xl border border-border/60 bg-card/60 p-4 ring-1 ${a.ring} transition-colors hover:border-border`}>
      <div className={`pointer-events-none absolute -right-6 -top-6 h-20 w-20 rounded-full bg-gradient-to-br ${a.bar} to-transparent blur-xl`} />
      <div className="relative flex items-start justify-between">
        <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{label}</span>
        <Icon className={`h-4 w-4 ${a.text} ${pulse ? "animate-pulse" : ""}`} />
      </div>
      <div className={`relative mt-2 text-2xl font-bold tabular-nums ${pulse ? a.text : "text-foreground"}`}>{value}</div>
      {hint && <div className="relative mt-0.5 text-[11px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function QuotaBar({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const danger = pct >= 90;
  const warn = pct >= 70 && pct < 90;
  const color = danger ? "bg-destructive" : warn ? "bg-amber-500" : "bg-primary";
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-mono tabular-nums text-foreground">
          {used}<span className="text-muted-foreground"> / {limit}</span>
        </span>
      </div>
      <div className="h-2 w-full overflow-hidden rounded-full bg-muted/40">
        <div className={`h-full rounded-full ${color} transition-all`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function fmtAvg(min: number | null): string {
  if (min === null) return "—";
  return min >= 60 ? `${(min / 60).toFixed(1)} h` : `${min} min`;
}

export function ModeratorOverview() {
  const statsFn = useServerFn(adminSupportStats);
  const quotaFn = useServerFn(getMyQuota);
  const countsFn = useServerFn(moderatorCounts);

  const [stats, setStats] = useState<SupportStats | null>(null);
  const [quota, setQuota] = useState<QuotaInfo | null>(null);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      if (alive) setRefreshing(true);
      try {
        const [s, q, c] = await Promise.all([statsFn(), quotaFn(), countsFn()]);
        if (!alive) return;
        setStats(s);
        setQuota(q as QuotaInfo);
        setCounts(c);
        setErr(null);
        setUpdatedAt(Date.now());
      } catch (e: any) {
        if (alive) setErr(e?.message || "Não foi possível carregar o painel.");
      } finally {
        if (alive) setRefreshing(false);
      }
    };
    load();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, 60_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [statsFn, quotaFn, countsFn]);

  const greeting = useMemo(() => {
    const h = new Date().getHours();
    return h < 12 ? "Bom dia" : h < 18 ? "Boa tarde" : "Boa noite";
  }, []);

  if (err) {
    return (
      <div className="rounded-2xl border border-destructive/50 bg-destructive/5 p-4 text-sm text-destructive">
        {err}
      </div>
    );
  }

  const loading = !stats || !counts || !quota;

  return (
    <div className="space-y-5">
      {/* Cabeçalho */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-foreground md:text-2xl">{greeting}, moderador 👋</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Seu resumo de atendimento e operação — tudo em tempo real.
          </p>
        </div>
        <div className="flex items-center gap-2 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          {refreshing ? (
            <RefreshCw className="h-3 w-3 animate-spin text-primary" />
          ) : (
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
          )}
          {updatedAt ? `atualizado ${new Date(updatedAt).toLocaleTimeString("pt-BR")}` : "sincronizando…"}
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-2 rounded-2xl border border-border/60 bg-card/60 p-8 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin text-primary" />
          Carregando suas estatísticas…
        </div>
      ) : (
        <>
          {/* KPIs de atendimento */}
          <div>
            <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Atendimento (24h)
            </h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard
                icon={Inbox}
                label="Aguardando retorno"
                value={String(stats.waitingNow)}
                hint="tickets esperando você"
                accent={stats.waitingNow > 0 ? "amber" : "emerald"}
                pulse={stats.waitingNow > 0}
              />
              <StatCard
                icon={Clock}
                label="Resposta média"
                value={fmtAvg(stats.avgMinutes)}
                hint="últimas 24h"
                accent="cyan"
              />
              <StatCard
                icon={CheckCircle2}
                label="Respondidos"
                value={String(stats.answered)}
                hint="nas últimas 24h"
                accent="emerald"
              />
              <StatCard
                icon={EyeOff}
                label="Não lidas pela equipe"
                value={String(stats.status.naoLidasPelaEquipe)}
                hint="mensagens de clientes"
                accent={stats.status.naoLidasPelaEquipe > 0 ? "amber" : "emerald"}
              />
            </div>
          </div>

          {/* KPIs de operação */}
          <div>
            <h3 className="mb-2 font-mono text-[10px] uppercase tracking-[0.2em] text-muted-foreground">
              Operação
            </h3>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatCard icon={Download} label="APKs na fila" value={String(counts.apkFila)} hint="Play Protect pendentes" accent={counts.apkFila > 0 ? "violet" : "emerald"} pulse={counts.apkFila > 0} />
              <StatCard icon={Sparkles} label="Trials ativos" value={String(counts.trialsAtivos)} hint="testes em andamento" accent="violet" />
              <StatCard icon={Users} label="Clientes" value={counts.clientes.toLocaleString("pt-BR")} hint="cadastrados no total" accent="cyan" />
              <StatCard icon={KeyRound} label="Licenças ativas" value={counts.licencasAtivas.toLocaleString("pt-BR")} hint="em operação" accent="primary" />
            </div>
          </div>

          {/* Minha cota + gráfico */}
          <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
            <div className="rounded-2xl border border-border/60 bg-card/60 p-4">
              <div className="mb-3 flex items-center gap-2">
                <Gauge className="h-4 w-4 text-primary" />
                <span className="text-sm font-semibold text-foreground">Minha cota de licenças</span>
              </div>
              {quota.unlimited ? (
                <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-sm text-primary">
                  Ilimitada ✨
                </div>
              ) : (
                <div className="space-y-4">
                  <QuotaBar label="Hoje" used={quota.daily.used} limit={quota.daily.limit} />
                  <QuotaBar label="Este mês" used={quota.monthly.used} limit={quota.monthly.limit} />
                  <p className="text-[11px] text-muted-foreground">
                    Restam <span className="font-semibold text-foreground">{quota.daily.remaining}</span> hoje
                    {" "}e <span className="font-semibold text-foreground">{quota.monthly.remaining}</span> no mês.
                  </p>
                </div>
              )}
            </div>

            <div className="rounded-2xl border border-border/60 bg-card/60 p-4">
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                Mensagens por hora (24h)
              </div>
              <ChartContainer
                className="h-56 w-full"
                config={{
                  clientes: { label: "Clientes", color: "hsl(var(--primary))" },
                  equipe: { label: "Equipe", color: "hsl(var(--accent))" },
                }}
              >
                <BarChart data={stats.hourly}>
                  <CartesianGrid vertical={false} strokeOpacity={0.15} />
                  <XAxis dataKey="hour" tickLine={false} axisLine={false} fontSize={10} interval={2} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} fontSize={10} width={24} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="clientes" stackId="a" fill="var(--color-clientes)" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="equipe" stackId="a" fill="var(--color-equipe)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ChartContainer>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
