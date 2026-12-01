import { useEffect, useRef, useState } from "react";
import { ShieldCheck, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { normalizeMfaCode, mfaVerificationMessage } from "@/lib/mfa-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * Step-up de 2FA para ações destrutivas. O servidor exige aal2 (2FA fresco);
 * aqui o admin confirma o código uma vez, a sessão sobe pra aal2 e a ação
 * original é repetida. Dispositivo confiável não pula isso.
 */
function StepUpMfaDialog({ open, onClose }: { open: boolean; onClose: (ok: boolean) => void }) {
  const [factorId, setFactorId] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) { setCode(""); return; }
    setLoading(true);
    void supabase.auth.mfa.listFactors().then(({ data }) => {
      const totp = data?.totp?.find((f) => f.status === "verified");
      setFactorId(totp?.id ?? null);
    }).finally(() => setLoading(false));
  }, [open]);

  const confirm = async () => {
    const c = normalizeMfaCode(code);
    if (!factorId) { toast.error("Nenhum 2FA ativo nesta conta."); return; }
    if (c.length !== 6) { toast.error("O código tem 6 dígitos."); return; }
    setBusy(true);
    try {
      const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId, code: c });
      if (error) { toast.error(mfaVerificationMessage(error)); return; }
      onClose(true);
    } catch (e) {
      toast.error(mfaVerificationMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(false); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display">
            <ShieldCheck className="h-5 w-5 text-primary" /> Confirme com 2FA
          </DialogTitle>
          <DialogDescription>
            Esta é uma ação sensível. Digite o código do seu app autenticador para continuar — só uma vez por sessão.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-6 text-muted-foreground">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : !factorId ? (
          <p className="text-sm text-amber-300">
            Não há 2FA ativo nesta conta. Ative a verificação em duas etapas nas configurações antes de usar ações sensíveis.
          </p>
        ) : (
          <div className="space-y-3">
            <Input
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="000000"
              value={code}
              onChange={(e) => setCode(normalizeMfaCode(e.target.value))}
              onKeyDown={(e) => e.key === "Enter" && confirm()}
              className="text-center font-mono text-xl tracking-[0.4em]"
              autoFocus
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => onClose(false)} disabled={busy}>Cancelar</Button>
              <Button onClick={confirm} disabled={busy || code.length !== 6}>
                {busy && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
                Confirmar
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Envolve chamadas de ações destrutivas: se o servidor responder
 * NEEDS_FRESH_MFA, abre o step-up, eleva a sessão e repete a ação uma vez.
 * Uso: const { runWithStepUp, dialog } = useStepUpMfa(); ... runWithStepUp(() => fn());
 * e renderize {dialog} no componente.
 */
export function useStepUpMfa() {
  const [open, setOpen] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const requireStepUp = () =>
    new Promise<boolean>((resolve) => { resolver.current = resolve; setOpen(true); });

  async function runWithStepUp<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e: any) {
      const msg = String(e?.message ?? e ?? "");
      if (msg.includes("NEEDS_FRESH_MFA")) {
        const ok = await requireStepUp();
        if (!ok) throw new Error("Confirmação de 2FA cancelada.");
        return await fn(); // sessão agora em aal2
      }
      throw e;
    }
  }

  const dialog = (
    <StepUpMfaDialog
      open={open}
      onClose={(ok) => { setOpen(false); const r = resolver.current; resolver.current = null; r?.(ok); }}
    />
  );

  return { runWithStepUp, dialog };
}
