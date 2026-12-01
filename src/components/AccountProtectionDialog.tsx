import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ShieldCheck, Loader2, Mail, KeyRound, Check } from "lucide-react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { markRecoveryVerified } from "@/lib/license.functions";
import { isEmailRateLimitError } from "@/lib/auth-email-errors";
import { markRecoveryCodeSent, getPendingRecoveryCode, clearPendingRecoveryCode } from "@/lib/pending-recovery-code";
import { maskEmail, webmailUrl } from "@/lib/email-display";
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
 * Gate "Proteja sua conta" antes do teste grátis. Força o membro a confirmar
 * que o e-mail dele recebe código — assim, se um dia esquecer a senha, o login
 * por código sempre o recupera e ele não perde a licença. É a favor do cliente.
 */
export function AccountProtectionDialog({
  open,
  onOpenChange,
  onVerified,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onVerified: () => void;
}) {
  const markVerified = useServerFn(markRecoveryVerified);
  const [email, setEmail] = useState<string>("");
  const [step, setStep] = useState<"intro" | "code">("intro");
  const [savedAck, setSavedAck] = useState(false);
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  // Foca o campo assim que entra na etapa do código (inclui a retomada ao voltar
  // do e-mail), pra já poder digitar/colar sem clicar.
  useEffect(() => {
    if (open && step === "code") {
      const t = window.setTimeout(() => codeRef.current?.focus(), 80);
      return () => window.clearTimeout(t);
    }
  }, [open, step]);

  useEffect(() => {
    if (!open) return;
    void supabase.auth.getUser().then(({ data }) => {
      const mail = data.user?.email ?? "";
      setEmail(mail);
      // Retomada: se um código já foi enviado nesta sessão pra esta conta,
      // volta direto pra tela do código (não reseta ao voltar do e-mail).
      const pending = getPendingRecoveryCode();
      if (pending && pending.email === mail) {
        setStep("code");
        setSavedAck(true);
        const remaining = Math.max(0, 60 - Math.floor((Date.now() - pending.at) / 1000));
        if (remaining > 0) startCooldown(remaining); else setCooldown(0);
      } else {
        setStep("intro"); setCode(""); setSavedAck(false);
      }
    });
  }, [open]);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const startCooldown = (secs = 60) => {
    setCooldown(secs);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setCooldown((c) => {
        if (c <= 1 && timer.current) { clearInterval(timer.current); timer.current = null; }
        return Math.max(0, c - 1);
      });
    }, 1000);
  };

  const sendCode = async () => {
    setSending(true);
    try {
      // Usa o OTP por e-mail (amarrado ao e-mail, não à sessão) — mais robusto
      // que reauthenticate(), que falhava quando o token de sessão renovava. E
      // usa o template "Magic link or OTP" já personalizado.
      const { error } = await supabase.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
      if (error) {
        // Causa comum: limite de envio de e-mail do provedor (429).
        if (isEmailRateLimitError(error)) {
          startCooldown();
          toast.error("Muitos códigos foram pedidos agora há pouco. Aguarde cerca de 1 minuto e toque em enviar de novo.");
        } else {
          toast.error("Não foi possível enviar o código agora. Tente de novo em instantes.");
        }
        if (import.meta.env.DEV) console.error("signInWithOtp() falhou:", error);
        return;
      }
      markRecoveryCodeSent(email);
      setStep("code");
      startCooldown();
      toast.success("Enviamos um código para o seu e-mail. Confira a caixa de entrada e o spam.");
    } catch (e) {
      if (import.meta.env.DEV) console.error("signInWithOtp() exceção:", e);
      toast.error("Falha ao enviar o código. Tente de novo.");
    } finally {
      setSending(false);
    }
  };

  const verify = async (tokenArg?: string) => {
    if (verifying) return;
    // Aceita 6 a 8 dígitos (o OTP do Supabase é configurável). NÃO cortar em 6:
    // esse corte truncava o código de 8 e causava "inválido".
    const token = (tokenArg ?? code).replace(/\D/g, "").slice(0, 8);
    if (token.length < 6) { toast.error("Digite o código completo."); return; }
    if (!email) { toast.error("Reabra esta janela para confirmar seu e-mail."); return; }
    setVerifying(true);
    try {
      const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
      if (error) {
        toast.error("Código inválido ou expirado. Peça um novo e use o e-mail mais recente.");
        return;
      }
      await markVerified({ data: {} });
      clearPendingRecoveryCode();
      toast.success("Conta protegida! Agora é só resgatar seu teste. ✅");
      onVerified();
      onOpenChange(false);
    } catch (e: any) {
      toast.error(e?.message ?? "Não foi possível concluir agora. Tente de novo.");
    } finally {
      setVerifying(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 font-display">
            <ShieldCheck className="h-5 w-5 text-primary" /> Proteja sua conta antes de começar
          </DialogTitle>
          <DialogDescription>
            Passo rápido e só uma vez. É pra você nunca perder o acesso — nem a licença.
          </DialogDescription>
        </DialogHeader>

        {step === "intro" ? (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Muita gente esquece a senha e fica travada. Pra isso não acontecer com você, a gente garante
              sua recuperação agora: se um dia esquecer a senha, você entra com um
              <strong className="text-foreground"> código no e-mail</strong>, sem depender de ninguém.
            </p>
            <div className="rounded-md border border-border/50 bg-muted/30 p-3 text-sm">
              <div className="flex items-center gap-2 text-muted-foreground">
                <Mail className="h-4 w-4 shrink-0 text-primary" />
                <span>E-mail da sua conta:</span>
              </div>
              <div className="mt-1 break-all font-mono text-foreground">{email || "…"}</div>
            </div>
            <label className="flex items-start gap-2 text-sm text-foreground">
              <input
                type="checkbox"
                checked={savedAck}
                onChange={(e) => setSavedAck(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-primary"
              />
              <span>Já guardei meu e-mail e minha senha em um lugar seguro (anotados ou no gerenciador de senhas).</span>
            </label>
            <Button onClick={() => void sendCode()} disabled={sending || !savedAck || !email} className="w-full">
              {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Mail className="mr-1.5 h-4 w-4" />}
              {email ? `Enviar código para ${maskEmail(email)}` : "Enviar código para o meu e-mail"}
            </Button>
            <p className="text-[11px] text-muted-foreground">
              Não recebe mais e-mail nesse endereço? Troque o e-mail da conta antes de continuar, ou fale com o suporte.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Digite o código que enviamos para <strong className="text-foreground">{email}</strong>.
              Isso confirma que você recebe nossos e-mails — sua recuperação está garantida.
            </p>
            <Input
              ref={codeRef}
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="000000"
              value={code}
              onPaste={(e) => {
                const t = (e.clipboardData.getData("text") || "").replace(/\D/g, "").slice(0, 8);
                if (t.length >= 6) { e.preventDefault(); setCode(t); void verify(t); }
              }}
              onChange={(e) => {
                // Aceita 6 a 8 dígitos (o tamanho do OTP é configurável no Supabase).
                const next = e.target.value.replace(/\D/g, "").slice(0, 8);
                setCode(next);
                // Envia sozinho ao encher (8 dígitos). Para 6, use o botão.
                if (next.length === 8) void verify(next);
              }}
              onKeyDown={(e) => e.key === "Enter" && verify()}
              className="text-center font-mono text-xl tracking-[0.35em]"
            />
            {webmailUrl(email) && (
              <a
                href={webmailUrl(email) as string}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
              >
                <Mail className="h-3.5 w-3.5" /> Abrir meu e-mail para pegar o código
              </a>
            )}
            <Button onClick={() => verify()} disabled={verifying || code.length < 6} className="w-full">
              {verifying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}
              Confirmar e proteger minha conta
            </Button>
            <div className="flex items-center justify-between text-xs">
              <button
                type="button"
                onClick={() => { clearPendingRecoveryCode(); setStep("intro"); setCode(""); }}
                className="text-muted-foreground hover:text-foreground"
              >
                Voltar
              </button>
              <button
                type="button"
                disabled={cooldown > 0 || sending}
                onClick={sendCode}
                className="inline-flex items-center gap-1 text-primary hover:underline disabled:opacity-50"
              >
                <KeyRound className="h-3.5 w-3.5" />
                {cooldown > 0 ? `Reenviar em ${cooldown}s` : "Reenviar código"}
              </button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
