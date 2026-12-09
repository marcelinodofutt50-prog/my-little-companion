import { useEffect, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Gift, Loader2, Copy, GraduationCap, ArrowRight, Send } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { generateTrial } from "@/lib/license.functions";
import { getDeviceSignature } from "@/lib/device-signature";
import { TrialConsentDialog } from "@/components/TrialConsentDialog";
import { AccountProtectionDialog } from "@/components/AccountProtectionDialog";
import { getPendingRecoveryCode, clearPendingRecoveryCode } from "@/lib/pending-recovery-code";
import { GANGSTAR_TELEGRAM_BOT_URL } from "@/lib/shadow-links";

type TrialResult = {
  username: string;
  email: string;
  password: string;
  server_ip?: string | null;
  expires_at?: string | null;
};

/**
 * Cartão de ativação do teste grátis de 3h30.
 * Aparece somente para quem ainda não tem nenhuma licença ativa.
 */
export function TrialActivationCard({ onDone, onRefresh }: { onDone?: () => void; onRefresh?: () => void }) {
  const run = useServerFn(generateTrial);
  const [loading, setLoading] = useState(false);
  const [creds, setCreds] = useState<TrialResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [consentOpen, setConsentOpen] = useState(false);
  // Reabre o gate se há um código pendente desta sessão (ex.: voltou do e-mail
  // e a árvore re-montou) — assim o fluxo não recomeça do zero.
  const [protectOpen, setProtectOpen] = useState(() => !!getPendingRecoveryCode());

  const mounted = useRef(false);
  const activationPending = useRef(false);
  const pendingConsentId = useRef<string | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function activate(consentId: string) {
    if (!mounted.current || activationPending.current) return;
    activationPending.current = true;
    setLoading(true);
    setError(null);
    try {
      const res = (await run({ data: { ...getDeviceSignature(), consentId } })) as TrialResult;
      if (!mounted.current) return;
      setCreds(res);
      toast.success("Teste grátis ativado! Você tem 3 horas e 30 minutos.");
      onDone?.();
    } catch (e: any) {
      if (!mounted.current) return;
      const msg = String(e?.message ?? e ?? "Falha ao gerar o teste").replace(/^Error:\s*/, "");
      // Gate "Proteja sua conta": abre o passo de verificação e retoma o resgate
      // com o mesmo consentimento depois que o e-mail for confirmado.
      if (msg === "RECOVERY_NOT_VERIFIED") {
        pendingConsentId.current = consentId;
        setProtectOpen(true);
        return;
      }
      onRefresh?.();
      setError(msg);
      toast.error("Não foi possível gerar o teste", { description: msg });
    } finally {
      activationPending.current = false;
      if (mounted.current) setLoading(false);
    }
  }

  return (
    <section className="enterprise-surface overflow-hidden" aria-labelledby="trial-title">
      <TrialConsentDialog open={consentOpen} onOpenChange={setConsentOpen} onAccepted={(id) => void activate(id)} />
      <AccountProtectionDialog
        open={protectOpen}
        onOpenChange={(o) => { setProtectOpen(o); if (!o) clearPendingRecoveryCode(); }}
        onVerified={() => { if (pendingConsentId.current) void activate(pendingConsentId.current); }}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 px-5 py-4">
        <div>
          <h2 id="trial-title" className="font-mono text-sm font-bold uppercase">Teste grátis de 3h30</h2>
          <p className="mt-1 text-xs text-muted-foreground">Um teste por pessoa · uso pessoal · credenciais liberadas na hora</p>
        </div>
        <Gift className="h-5 w-5 text-primary" />
      </div>
      <div className="space-y-3 p-5">
        {!creds && (
          <>
            <p className="text-sm text-muted-foreground">
              Ative agora e receba um login válido por 3 horas e 30 minutos. Quando o contador zerar, o acesso é encerrado automaticamente.
            </p>
            <Button onClick={() => setConsentOpen(true)} disabled={loading} className="font-mono text-[10px] uppercase">
              {loading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Gift className="mr-2 h-4 w-4" />}
              {loading ? "Gerando seu teste…" : "Ativar teste grátis"}
            </Button>
            {error && (
              <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">{error}</p>
            )}
          </>
        )}
        {creds && (
          <div className="space-y-1.5 rounded-md border border-border/60 bg-background/60 p-3 font-mono text-xs">
            {[
              { label: "Usuário", value: creds.username },
              { label: "E-mail", value: creds.email },
              { label: "Senha", value: creds.password },
              { label: "Servidor", value: creds.server_ip || "—" },
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">{row.label}</span>
                <button
                  type="button"
                  className="flex items-center gap-1.5 truncate text-foreground hover:text-primary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(String(row.value ?? ""));
                      if (mounted.current) toast.success("Copiado!");
                    } catch {
                      if (mounted.current) toast.error("Não foi possível copiar. Selecione o texto e copie manualmente.");
                    }
                  }}
                >
                  <span className="truncate">{row.value}</span>
                  <Copy className="h-3 w-3 shrink-0" />
                </button>
              </div>
            ))}
            <p className="pt-1 text-[10px] normal-case text-muted-foreground">
              Salve estes dados. Seu teste dura 3 horas e 30 minutos a partir de agora.
            </p>
          </div>
        )}
        {creds && (
          <Link
            to="/tutoriais"
            className="group flex items-center gap-3 rounded-lg border border-primary/30 bg-gradient-to-br from-primary/10 via-primary/5 to-transparent p-4 transition-colors hover:border-primary/50"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-primary">
              <GraduationCap className="h-5 w-5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-foreground">
                Primeiro acesso? Comece pela Central de Treinamento
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                Como instalar, logar e configurar tudo certo nas suas 3h30 — passo a passo.
              </span>
            </span>
            <ArrowRight className="h-4 w-4 shrink-0 text-primary transition-transform group-hover:translate-x-0.5" />
          </Link>
        )}

        {/* Teste da Gangstar: criado pelo bot oficial no Telegram (externo ao site). */}
        <a
          href={GANGSTAR_TELEGRAM_BOT_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="group flex items-center gap-3 rounded-lg border border-sky-500/30 bg-gradient-to-br from-sky-500/10 to-transparent p-3 transition-colors hover:border-sky-500/50"
        >
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-sky-500/30 bg-sky-500/10 text-sky-400">
            <Send className="h-4 w-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm font-bold text-foreground">Quer testar a Gangstar?</span>
            <span className="mt-0.5 block text-xs text-muted-foreground">
              O teste grátis de 24h é pelo nosso bot no Telegram — manda <span className="font-mono">/start</span> e recebe na hora.
            </span>
          </span>
          <ArrowRight className="h-4 w-4 shrink-0 text-sky-400 transition-transform group-hover:translate-x-0.5" />
        </a>
      </div>
    </section>
  );
}
