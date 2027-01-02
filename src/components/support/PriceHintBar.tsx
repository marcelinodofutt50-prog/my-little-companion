import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Tag, X, Loader2, ChevronDown } from "lucide-react";
import { listPlanPricing, type PlanPricing } from "@/lib/plan-pricing.functions";
import { formatBrl } from "@/lib/plans";

// Cache na memória do módulo: os pisos mudam raramente.
let cache: PlanPricing[] | null = null;

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

// Como o cliente costuma chamar cada produto (além do nome exato).
const SYNONYMS: Record<string, string[]> = {
  "login-lifetime": ["vitalicio", "vitalicia", "lifetime", "pra sempre", "para sempre", "permanente"],
  "login-30d": ["30 dias", "30dias", "mensal", "um mes", "1 mes", "mensalidade"],
  "login-7d": ["7 dias", "7dias", "semanal", "uma semana", "semana"],
  "upgrade-457-to-46": ["upgrade", "atualizar versao", "4.6", "4.5.7"],
  "server-monthly": ["renovar servidor", "renovacao servidor", "renovacao de servidor", "renovar o servidor"],
  "server-monthly-legacy": ["cliente antigo", "renovacao antigo", "legacy"],
  "server-monthly-batroox": ["renovar batroox", "servidor batroox", "renovacao batroox"],
  "source-yaarsa": ["yaarsa"],
  "source-full": ["codigo fonte", "codigo-fonte", "fonte btmob", "btmob completo", "fonte completa", "source"],
  "partner-reseller-60d": ["revenda", "reseller", "revender", "revendedor"],
  "play-protect-monthly": ["play protect", "playprotect"],
  "server-managed-monthly": ["gestao mensal", "gerenciar servidor", "gestao do servidor"],
  "server-deploy-basic": ["subir servidor", "subimos", "hospedar servidor"],
  "server-deploy-managed": ["subida protecao", "supervisao", "protecao supervisao"],
  "vps-starter": ["vps starter", "vps basico"],
  "vps-performance": ["vps performance"],
  "vps-pro": ["vps pro", "vps gpu"],
};

/** Acha o(s) plano(s) que o cliente mencionou no texto recente. */
function matchPlans(text: string, plans: PlanPricing[]): PlanPricing[] {
  const t = norm(text);
  if (!t.trim()) return [];
  let best = 0;
  const scored = plans.map((p) => {
    let score = 0;
    for (const kw of SYNONYMS[p.slug] ?? []) if (t.includes(norm(kw))) score += 2;
    const nm = norm(p.name);
    if (nm.length >= 5 && t.includes(nm)) score += 3; // nome exato pesa mais
    if (score > best) best = score;
    return { p, score };
  });
  if (best === 0) return [];
  return scored.filter((s) => s.score === best).map((s) => s.p).slice(0, 3);
}

/**
 * Faixa de desconto para o atendente. Em vez de despejar a tabela toda, lê o que
 * o cliente falou e destaca SÓ o produto mencionado (o menor valor que pode
 * fechar). Se o cliente falou de preço mas não citou produto, oferece a tabela
 * recolhida.
 */
export function PriceHintBar({
  customerMessages = [],
  intent = false,
}: {
  customerMessages?: string[];
  intent?: boolean;
}) {
  const fn = useServerFn(listPlanPricing);
  const [rows, setRows] = useState<PlanPricing[] | null>(cache);
  const [hidden, setHidden] = useState(false);
  const [showAll, setShowAll] = useState(false);

  useEffect(() => {
    if (cache) return;
    fn()
      .then((r) => {
        cache = r;
        setRows(r);
      })
      .catch(() => {});
  }, [fn]);

  // Contexto por recência: varre do mais recente ao mais antigo e para no
  // ÚLTIMO produto que o cliente falou. Nada de juntar vários.
  const matched = useMemo(() => {
    if (!rows) return [];
    for (let i = customerMessages.length - 1; i >= 0; i--) {
      const m = matchPlans(customerMessages[i] ?? "", rows);
      if (m.length) return m;
    }
    return [];
  }, [rows, customerMessages]);

  // Nada relevante: nem produto citado, nem fala de preço.
  if (!intent && matched.length === 0) return null;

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
    <div className="border-b border-amber-500/20 bg-amber-500/5 px-3 py-2">
      <div className="mb-1.5 flex items-center justify-between">
        <span className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-amber-400">
          <Tag className="h-3 w-3" /> Desconto permitido
        </span>
        <button type="button" onClick={() => setHidden(true)} className="text-muted-foreground hover:text-foreground" title="Esconder">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {!rows && (
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" /> carregando…
        </div>
      )}

      {/* Produto que o cliente falou — destaque */}
      {rows && matched.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {matched.map((r) => (
            <div key={r.slug} className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5">
              <div className="text-xs font-semibold text-foreground">{r.name}</div>
              <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-[11px]">
                <span className="text-muted-foreground">pode fechar até</span>
                <span className="tabular-nums text-sm font-bold text-emerald-400">{formatBrl(r.min_price)}</span>
                <span className="tabular-nums text-muted-foreground">· cheio {formatBrl(r.price_brl)}</span>
                {r.max_discount > 0 && (
                  <span className="tabular-nums text-amber-400">· -{formatBrl(r.max_discount)}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Falou de preço mas não citou produto — tabela recolhida */}
      {rows && matched.length === 0 && (
        <div>
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
          >
            <ChevronDown className={`h-3 w-3 transition-transform ${showAll ? "rotate-180" : ""}`} />
            {showAll ? "ocultar tabela de preços" : "cliente falou de preço — ver tabela"}
          </button>
          {showAll && (
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {rows.map((r) => (
                <span key={r.slug} className="rounded-md border border-border/60 bg-card/60 px-2 py-0.5 text-[11px] leading-tight">
                  <span className="text-foreground">{r.name}:</span>{" "}
                  <span className="tabular-nums font-semibold text-emerald-400">mín {formatBrl(r.min_price)}</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
