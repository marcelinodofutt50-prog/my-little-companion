import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { KeyRound, Loader2, Mail, ArrowLeft } from "lucide-react";
import { z } from "zod";
import { SiteHeader } from "@/components/SiteHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import { isEmailRateLimitError } from "@/lib/auth-email-errors";
import { webmailUrl } from "@/lib/email-display";
import { siteUrl } from "@/lib/site-url";

export const Route = createFileRoute("/entrar-codigo")({
  validateSearch: (s: Record<string, unknown>): { next?: string } => ({
    next: typeof s.next === "string" ? s.next : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Entrar com código — Shadow" },
      { name: "description", content: "Esqueceu a senha? Entre na sua conta Shadow com um código enviado para o seu e-mail." },
    ],
    links: [{ rel: "canonical", href: siteUrl("/entrar-codigo") }],
  }),
  component: CodeLoginPage,
});

const emailSchema = z.string().trim().email().max(255);
const RESEND_COOLDOWN_SECS = 60;

function CodeLoginPage() {
  const navigate = useNavigate();
  const { next } = Route.useSearch();

  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  // Foca o campo do código assim que entra nessa etapa.
  useEffect(() => {
    if (step === "code") {
      const t = window.setTimeout(() => codeRef.current?.focus(), 80);
      return () => window.clearTimeout(t);
    }
  }, [step]);

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);

  const startCooldown = () => {
    setCooldown(RESEND_COOLDOWN_SECS);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => {
      setCooldown((c) => {
        if (c <= 1 && timer.current) { clearInterval(timer.current); timer.current = null; }
        return Math.max(0, c - 1);
      });
    }, 1000);
  };

  const sendCode = async () => {
    const clean = email.trim().toLowerCase();
    if (!emailSchema.safeParse(clean).success) {
      toast.error("Digite um e-mail válido.");
      return;
    }
    setSending(true);
    try {
      // shouldCreateUser:false => o código só entra em contas que já existem,
      // nunca cria conta nova por aqui.
      const { error } = await supabase.auth.signInWithOtp({
        email: clean,
        options: { shouldCreateUser: false },
      });
      // Limite de envio de e-mail (429): não adianta avançar pra tela de código
      // porque nenhum e-mail vai chegar. Orienta a aguardar. (Não é enumeração:
      // o limite é sobre volume de envio, não sobre a conta existir.)
      if (isEmailRateLimitError(error)) {
        startCooldown();
        toast.error("Muitos códigos foram pedidos agora há pouco. Aguarde cerca de 1 minuto e tente de novo.");
        return;
      }
      // Demais casos (inclusive conta inexistente): mensagem neutra de propósito,
      // não revela se o e-mail tem conta (evita enumeração). Se existir, o código chega.
      setEmail(clean);
      setStep("code");
      startCooldown();
      toast.success("Se existir uma conta com esse e-mail, enviamos um código de 6 dígitos. Confira sua caixa de entrada e o spam.");
    } catch {
      toast.error("Não foi possível enviar o código agora. Tente de novo em instantes.");
    } finally {
      setSending(false);
    }
  };

  const verify = async (tokenArg?: string) => {
    if (verifying) return;
    // Aceita 6 a 8 dígitos (OTP configurável). NÃO cortar em 6 — truncava o de 8.
    const token = (tokenArg ?? code).replace(/\D/g, "").slice(0, 8);
    if (token.length < 6) {
      toast.error("Digite o código completo.");
      return;
    }
    setVerifying(true);
    try {
      const { error } = await supabase.auth.verifyOtp({ email, token, type: "email" });
      if (error) {
        toast.error("Código inválido ou expirado. Peça um novo e tente de novo.");
        return;
      }
      toast.success("Entrando…");
      navigate({ to: (next as any) || "/dashboard", search: {} as any });
    } catch {
      toast.error("Não foi possível validar o código agora. Tente de novo.");
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div className="min-h-screen bg-background">
      <SiteHeader />
      <main className="mx-auto flex max-w-md flex-col items-center px-4 py-10">
        <div className="w-full rounded-xl border border-border/60 bg-card/40 p-6 shadow-lg">
          <div className="mb-5 flex items-center gap-2">
            <KeyRound className="h-5 w-5 text-primary" />
            <h1 className="font-display text-lg font-semibold">Entrar com código</h1>
          </div>

          {step === "email" ? (
            <>
              <p className="mb-4 text-sm leading-relaxed text-muted-foreground">
                Esqueceu a senha? Sem problema. Digite o e-mail da sua conta e enviamos um
                <strong className="text-foreground"> código de 6 dígitos</strong> pra você entrar na hora — sem precisar lembrar a senha.
              </p>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">E-mail da conta</label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="voce@email.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && sendCode()}
                  className="pl-9"
                />
              </div>
              <Button onClick={sendCode} disabled={sending} className="mt-4 w-full">
                {sending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Mail className="mr-1.5 h-4 w-4" />}
                Enviar código
              </Button>
            </>
          ) : (
            <>
              <p className="mb-4 text-sm leading-relaxed text-muted-foreground">
                Enviamos um código para <strong className="text-foreground">{email}</strong>. Digite o código abaixo.
              </p>
              <label className="mb-1 block text-xs font-medium text-muted-foreground">Código de verificação</label>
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
                  className="mt-3 inline-flex items-center gap-1.5 text-xs text-primary hover:underline"
                >
                  <Mail className="h-3.5 w-3.5" /> Abrir meu e-mail para pegar o código
                </a>
              )}
              <Button onClick={() => verify()} disabled={verifying || code.length < 6} className="mt-4 w-full">
                {verifying ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <KeyRound className="mr-1.5 h-4 w-4" />}
                Entrar
              </Button>
              <div className="mt-3 flex items-center justify-between text-xs">
                <button
                  type="button"
                  onClick={() => { setStep("email"); setCode(""); }}
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                >
                  <ArrowLeft className="h-3.5 w-3.5" /> Trocar e-mail
                </button>
                <button
                  type="button"
                  disabled={cooldown > 0 || sending}
                  onClick={sendCode}
                  className="text-primary hover:underline disabled:opacity-50"
                >
                  {cooldown > 0 ? `Reenviar em ${cooldown}s` : "Reenviar código"}
                </button>
              </div>
            </>
          )}

          <div className="mt-5 flex flex-col gap-2 border-t border-border/50 pt-4 text-xs">
            <Link to="/auth" search={{}} className="text-muted-foreground hover:text-foreground">
              Prefiro entrar com senha
            </Link>
            <Link to="/recuperar" className="text-muted-foreground hover:text-foreground">
              Também perdi o acesso ao e-mail
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
