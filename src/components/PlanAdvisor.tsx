import { AlertTriangle } from "lucide-react";

/**
 * Aviso enxuto antes dos cards: deixa claro que os planos criam um NOVO login,
 * e que quem já tem login ativo deve usar a Renovação de Servidor. Os 3 "cards
 * de persona" foram removidos por repetirem exatamente os planos logo abaixo.
 */
export function PlanAdvisor({ className = "" }: { className?: string }) {
  return (
    <section
      className={`flex items-start gap-3 rounded-xl border border-amber-500/25 bg-amber-500/5 p-4 ${className}`}
    >
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
      <p className="text-xs leading-relaxed text-muted-foreground">
        <b className="text-foreground">Os planos abaixo criam um NOVO login</b> (usuário e senha
        novos). Se você já tem um login ativo e só precisa pagar a manutenção mensal, use a{" "}
        <b className="text-foreground">Renovação de Servidor</b>.
      </p>
    </section>
  );
}
