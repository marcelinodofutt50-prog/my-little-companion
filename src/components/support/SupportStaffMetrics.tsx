import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Loader2, Headset, CheckCircle2, KeyRound, Trophy } from "lucide-react";
import { supportStaffMetrics, type StaffMetric } from "@/lib/support-metrics.functions";
import { formatBrl } from "@/lib/plans";

const ROLE_LABEL: Record<StaffMetric["role"], string> = {
  admin: "Admin",
  support: "Moderador",
  moderator: "Suporte",
};
const ROLE_STYLE: Record<StaffMetric["role"], string> = {
  admin: "bg-primary/15 text-primary",
  support: "bg-violet-500/15 text-violet-400",
  moderator: "bg-cyan-500/15 text-cyan-400",
};

function initials(name: string) {
  return name.trim().slice(0, 2).toUpperCase();
}

export function SupportStaffMetrics() {
  const fn = useServerFn(supportStaffMetrics);
  const [rows, setRows] = useState<StaffMetric[] | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fn()
      .then((r) => alive && setRows(r))
      .catch((e) => alive && setErr(e?.message || "Falha ao carregar métricas."));
    return () => {
      alive = false;
    };
  }, [fn]);

  if (err) {
    return <div className="rounded-xl border border-destructive/50 p-4 text-sm text-destructive">{err}</div>;
  }
  if (!rows) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Carregando desempenho da equipe…
      </div>
    );
  }
  if (!rows.length) {
    return <div className="rounded-xl border border-border/60 bg-card/60 p-4 text-sm text-muted-foreground">Nenhum membro da equipe encontrado.</div>;
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        <Trophy className="h-3.5 w-3.5 text-amber-400" /> Desempenho da equipe
      </div>

      {/* Cabeçalho (desktop) */}
      <div className="hidden grid-cols-[1fr_auto_auto_auto] gap-3 px-3 text-[10px] uppercase tracking-wider text-muted-foreground md:grid">
        <span>Atendente</span>
        <span className="w-20 text-right">Atendidos</span>
        <span className="w-20 text-right">Finalizados</span>
        <span className="w-24 text-right">Licenças (mês)</span>
      </div>

      <div className="space-y-1.5">
        {rows.map((s, i) => (
          <div
            key={s.id}
            className="grid grid-cols-2 items-center gap-2 rounded-xl border border-border/60 bg-card/60 p-3 md:grid-cols-[1fr_auto_auto_auto] md:gap-3"
          >
            <div className="col-span-2 flex items-center gap-2.5 md:col-span-1">
              <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-bold text-primary">
                {initials(s.name)}
                {i === 0 && s.atendidos > 0 && (
                  <span className="absolute -right-1 -top-1 text-xs">👑</span>
                )}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-medium text-foreground">{s.name}</div>
                <span className={`inline-block rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider ${ROLE_STYLE[s.role]}`}>
                  {ROLE_LABEL[s.role]}
                </span>
              </div>
            </div>

            {/* Mobile: chips; Desktop: colunas */}
            <div className="flex items-center gap-1.5 text-cyan-400 md:w-20 md:justify-end md:text-foreground">
              <Headset className="h-3.5 w-3.5 md:hidden" />
              <span className="tabular-nums text-sm font-semibold">{s.atendidos}</span>
            </div>
            <div className="flex items-center gap-1.5 text-emerald-400 md:w-20 md:justify-end md:text-foreground">
              <CheckCircle2 className="h-3.5 w-3.5 md:hidden" />
              <span className="tabular-nums text-sm font-semibold">{s.finalizados}</span>
            </div>
            <div className="col-span-2 flex items-center gap-1.5 text-violet-400 md:col-span-1 md:w-24 md:justify-end md:text-foreground">
              <KeyRound className="h-3.5 w-3.5 md:hidden" />
              <span className="tabular-nums text-sm font-semibold">{s.licencasMes}</span>
              <span className="text-[10px] text-muted-foreground">de {s.licencasTotal} no total</span>
            </div>

            {/* Conquistas (fichas de resolução) */}
            <div className="col-span-2 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/40 pt-2 text-[11px] md:col-span-4">
              <span className="flex items-center gap-1 text-amber-400">
                <Trophy className="h-3 w-3" /> {s.resolucoes} resoluç{s.resolucoes === 1 ? "ão" : "ões"}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="text-cyan-400">
                {s.novosClientes} novo{s.novosClientes === 1 ? "" : "s"} cliente{s.novosClientes === 1 ? "" : "s"}
              </span>
              <span className="text-muted-foreground">·</span>
              <span className="text-emerald-400">{formatBrl(s.totalVendido)} vendidos</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
