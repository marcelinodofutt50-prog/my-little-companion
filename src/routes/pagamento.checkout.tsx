import { toast } from "sonner";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { listMyOrders } from "@/lib/orders.functions";
import { getMyProfile } from "@/lib/profile.functions";
import { saveCheckoutProfile } from "@/lib/checkout-profile.functions";
import { createMercadoPagoCheckout } from "@/lib/mercadopago.functions";
import { createCheckout } from "@/lib/checkout.functions";
import { PaymentTestModeBanner } from "@/components/PaymentTestModeBanner";
import { WinbackOffer } from "@/components/WinbackOffer";
import { cn } from "@/lib/utils";

// Preços de referência usados só para exibição (resumo / upsell). A cobrança
// real sai sempre do valor canônico do pedido (order.amount), conferido no
// servidor antes de abrir o Mercado Pago.
const PLAN_PRICES = {
  "login-30d": { amount: 750 },
  "login-lifetime": { amount: 1700 },
} as const;

export const Route = createFileRoute("/pagamento/checkout")({
  validateSearch: (search: Record<string, unknown>): { order?: string } => ({
    order: typeof search.order === "string" ? search.order : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Pagamento seguro — Shadow" },
      {
        name: "description",
        content:
          "Pague seu plano Shadow via Pix pelo Mercado Pago. A licença é liberada automaticamente após a confirmação do pagamento.",
      },
      { property: "og:title", content: "Pagamento seguro — Shadow" },
      { property: "og:description", content: "Pague seu plano Shadow com segurança pelo Mercado Pago." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CheckoutPage,
});

type Survey = {
  fullName: string;
  contact: string;
  firstTime: "sim" | "nao" | "";
  referred: "sim" | "nao" | "";
  referrer: string;
  source: string;
  consent: boolean;
};

const EMPTY: Survey = {
  fullName: "",
  contact: "",
  firstTime: "",
  referred: "",
  referrer: "",
  source: "",
  consent: false,
};

const SOURCES = ["Telegram", "Indicação de amigo", "Instagram / TikTok", "Google", "YouTube", "Outro"];

/** Chave estável por navegador para repreencher o cadastro em compras futuras. */
const LAST_SURVEY_KEY = "shadow:checkout-survey:last";

/** Converte o checkout_profile salvo (snake_case) para o formato do formulário. */
function surveyFromSaved(
  p:
    | {
        full_name?: string | null;
        contact?: string | null;
        first_time?: boolean | null;
        referred?: boolean | null;
        referrer?: string | null;
        source?: string | null;
      }
    | null
    | undefined,
): Partial<Survey> {
  if (!p) return {};
  const asYesNo = (b: boolean | null | undefined): "sim" | "nao" | "" =>
    b === true ? "sim" : b === false ? "nao" : "";
  return {
    fullName: p.full_name ?? "",
    contact: p.contact ?? "",
    firstTime: asYesNo(p.first_time),
    referred: asYesNo(p.referred),
    referrer: p.referrer ?? "",
    source: p.source ?? "",
  };
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;

function contactKind(v: string): "email" | "phone" | null {
  const clean = v.trim();
  if (EMAIL_RE.test(clean)) return "email";
  const digits = clean.replace(/\D/g, "");
  if (digits.length >= 10 && digits.length <= 13) return "phone";
  return null;
}

function validate(s: Survey): Partial<Record<keyof Survey, string>> {
  const e: Partial<Record<keyof Survey, string>> = {};
  const name = s.fullName.trim();
  if (name.length < 3) e.fullName = "Informe seu nome completo (mínimo 3 letras).";
  else if (!name.includes(" ")) e.fullName = "Informe nome e sobrenome.";
  else if (name.length > 80) e.fullName = "Nome muito longo.";

  if (!s.contact.trim()) e.contact = "Informe um e-mail ou telefone para contato.";
  else if (!contactKind(s.contact)) e.contact = "E-mail inválido ou telefone com DDD incompleto.";

  // "primeira compra?" e "alguém te indicou?" são opcionais (menos atrito).
  if (s.referred === "sim" && s.referrer.trim().length < 2)
    e.referrer = "Diga quem te indicou (apelido, @user ou código).";

  if (!s.consent) e.consent = "É necessário aceitar o uso dos dados para continuar.";
  return e;
}

function brl(v: number) {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function CheckoutPage() {
  const { order } = Route.useSearch();
  const storageKey = order ? `shadow:checkout-survey:${order}` : "";

  const [survey, setSurvey] = useState<Survey>(EMPTY);
  const [confirmed, setConfirmed] = useState(false);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);
  const [didSeed, setDidSeed] = useState(false);
  const [wasSeeded, setWasSeeded] = useState(false);
  const { data: orders } = useQuery({
    queryKey: ["my-orders-checkout"],
    queryFn: () => listMyOrders({ data: {} }),
    staleTime: 60 * 1000,
  });
  const { data: profile } = useQuery({
    queryKey: ["my-profile-checkout"],
    queryFn: () => getMyProfile(),
    staleTime: 5 * 60 * 1000,
  });

  const current = useMemo(() => orders?.find((o) => o.id === order) ?? null, [orders, order]);

  async function payWithMercadoPago() {
    if (!current) return;
    setPaying(true);
    try {
      const res = await createMercadoPagoCheckout({
        data: { orderId: current.id, returnOrigin: window.location.origin },
      });
      if (res && "url" in res && res.url) {
        window.location.assign(res.url);
        return;
      }
      toast.error((res && "error" in res && res.error) || "Não foi possível abrir o Mercado Pago.");
    } catch {
      toast.error("Não foi possível abrir o Mercado Pago. Tente novamente.");
    } finally {
      setPaying(false);
    }
  }

  // Oferta de recuperação (winback): se o cliente abandona AQUI no pagamento,
  // aceitar o cupom gera um novo pedido já com o desconto e leva pro checkout dele.
  async function applyWinbackCoupon(code: string, planSlug: string) {
    try {
      const r: any = await createCheckout({
        data: {
          planSlug,
          couponCode: code,
          includeServer: current?.price?.include_server ?? false,
          addSigner: current?.price?.add_signer ?? false,
          returnOrigin: window.location.origin,
        },
      });
      if (r?.checkoutUrl) {
        window.location.assign(r.checkoutUrl);
        return;
      }
      toast.error("Não foi possível aplicar o cupom. Tente novamente.");
    } catch (e) {
      toast.error((e as Error)?.message ?? "Não foi possível aplicar o cupom.");
    }
  }

  const errors = validate(survey);
  const set = (patch: Partial<Survey>) => setSurvey((s) => ({ ...s, ...patch }));

  // Pré-preenche o cadastro para o cliente não redigitar tudo a cada compra.
  // Prioridade: (1) rascunho deste pedido; (2) cadastro do último pedido;
  // (3) último cadastro salvo neste navegador; (4) nome/e-mail do perfil.
  // O consentimento LGPD nunca é pré-marcado — o cliente confirma a cada compra.
  useEffect(() => {
    if (didSeed) return;

    // (1) rascunho em andamento deste mesmo pedido (inclui consentimento)
    if (storageKey) {
      try {
        const raw = window.localStorage.getItem(storageKey);
        if (raw) {
          setSurvey({ ...EMPTY, ...JSON.parse(raw) });
          setDidSeed(true);
          return;
        }
      } catch {
        /* ignore */
      }
    }

    // as demais fontes precisam das consultas resolvidas
    if (orders === undefined || profile === undefined) return;

    let seed: Partial<Survey> | null = null;

    // (2) cadastro do pedido mais recente que já tenha um
    const prior = orders.find((o) => o.checkout_profile);
    if (prior?.checkout_profile) seed = surveyFromSaved(prior.checkout_profile);

    // (3) último cadastro salvo neste navegador
    if (!seed) {
      try {
        const raw = window.localStorage.getItem(LAST_SURVEY_KEY);
        if (raw) seed = JSON.parse(raw) as Partial<Survey>;
      } catch {
        /* ignore */
      }
    }

    // (4) nome/e-mail do perfil + inferir "primeira compra" pelo histórico
    if (!seed && profile) {
      const everBought = orders.some((o) => o.stage === "delivered" || o.stage === "paid");
      seed = {
        fullName: profile.full_name || profile.display_name || "",
        contact: profile.email || "",
        firstTime: everBought ? "nao" : "sim",
      };
    }

    // consentimento sempre começa desmarcado (LGPD)
    if (seed) {
      setSurvey({ ...EMPTY, ...seed, consent: false });
      setWasSeeded(true);
    }
    setDidSeed(true);
  }, [didSeed, storageKey, orders, profile]);

  async function confirmSurvey() {
    setTouched(true);
    setSaveError(null);
    if (Object.keys(errors).length > 0) return;
    setSaving(true);
    try {
      const res: any = await saveCheckoutProfile({
        data: {
          orderId: order!,
          fullName: survey.fullName.trim(),
          contact: survey.contact.trim(),
          contactKind: contactKind(survey.contact)!,
          firstTime: survey.firstTime ? (survey.firstTime as "sim" | "nao") : undefined,
          referred: survey.referred ? (survey.referred as "sim" | "nao") : undefined,
          referrer: survey.referrer.trim(),
          source: survey.source,
          lgpdConsent: true,
        },
      });
      if (!res?.ok) throw new Error(res?.error ?? "Não foi possível salvar seu cadastro.");
      try {
        if (storageKey) window.localStorage.setItem(storageKey, JSON.stringify(survey));
        // cópia estável (sem consentimento) para repreencher futuras compras
        window.localStorage.setItem(LAST_SURVEY_KEY, JSON.stringify({ ...survey, consent: false }));
      } catch {
        /* ignore */
      }
      setConfirmed(true);
      setWasSeeded(false);
      toast.success("Cadastro salvo! Agora é só pagar.");
      setTimeout(
        () => document.getElementById("pagamento-step")?.scrollIntoView({ behavior: "smooth", block: "start" }),
        60,
      );
    } catch (e) {
      setSaveError((e as Error)?.message ?? "Falha ao salvar o cadastro.");
    }
    setSaving(false);
  }

  return (
    <main className="min-h-screen bg-background">
      <PaymentTestModeBanner anyProviderActive={true} />
      <WinbackOffer onUseCoupon={(code, slug) => void applyWinbackCoupon(code, slug)} />

      <div className="mx-auto w-full max-w-5xl px-4 py-8">
        <Link
          to="/planos"
          className="mb-6 inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Voltar aos planos
        </Link>

        <header className="mb-7">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-neon/30 bg-neon/5 px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-neon">
            <ShieldCheck className="h-3.5 w-3.5" /> Checkout seguro
          </span>
          <h1 className="mt-3 font-display text-4xl font-bold tracking-tight">
            Finalize sua{" "}
            <span className="bg-gradient-to-r from-neon to-emerald-400 bg-clip-text text-transparent">compra</span>
          </h1>
          <p className="mt-2 max-w-xl text-sm text-muted-foreground">
            Pagamento via Pix no ambiente do Mercado Pago. Seus dados de cartão nunca passam pelo Shadow e a
            licença é liberada automaticamente após a confirmação.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <TrustChip icon={Zap}>Pix — aprovação na hora</TrustChip>
            <TrustChip icon={BadgeCheck}>Liberação automática</TrustChip>
            <TrustChip icon={ShieldCheck}>Ambiente seguro Mercado Pago</TrustChip>
          </div>
        </header>

        {!order ? (
          <div className="rounded-xl border border-danger/40 bg-danger/5 p-4">
            <p className="flex items-center gap-2 font-mono text-xs text-danger">
              <AlertTriangle className="h-4 w-4" /> Pedido não encontrado. Volte e escolha o plano novamente.
            </p>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <div className="space-y-5">
              {/* Passo 1 — cadastro */}
              <section className="rounded-2xl border border-border bg-card/60 p-5 sm:p-6">
                <StepHeader
                  n={1}
                  title="Cadastro rápido"
                  subtitle="Leva 30 segundos e garante o envio dos dados de acesso após a compra."
                  done={confirmed}
                />

                {!confirmed && wasSeeded && (
                  <div className="mt-4 flex items-start justify-between gap-3 rounded-xl border border-neon/25 bg-neon/5 p-3">
                    <p className="flex items-start gap-2 text-xs text-muted-foreground">
                      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neon" />
                      Preenchemos com os dados da sua última compra. Confira e edite se precisar.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSurvey(EMPTY);
                        setWasSeeded(false);
                      }}
                      className="shrink-0 text-[11px] font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      Limpar
                    </button>
                  </div>
                )}

                {confirmed ? (
                  <div className="mt-4 rounded-xl border border-neon/25 bg-neon/5 p-4">
                    <div className="flex items-center justify-between">
                      <p className="flex items-center gap-1.5 text-xs font-semibold text-neon">
                        <CheckCircle2 className="h-4 w-4" /> Cadastro salvo
                      </p>
                      <button
                        type="button"
                        onClick={() => setConfirmed(false)}
                        className="text-[11px] font-semibold text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      >
                        Editar
                      </button>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <Chip>{survey.fullName}</Chip>
                      <Chip>{survey.contact}</Chip>
                      {survey.firstTime && (
                        <Chip>{survey.firstTime === "sim" ? "Primeira compra" : "Já é cliente"}</Chip>
                      )}
                      {survey.referred && (
                        <Chip>{survey.referred === "sim" ? `Indicado por ${survey.referrer}` : "Sem indicação"}</Chip>
                      )}
                      {survey.source && <Chip>{survey.source}</Chip>}
                    </div>
                  </div>
                ) : (
                  <div className="mt-4 space-y-4">
                    <Field label="Nome completo" required error={touched ? errors.fullName : undefined}>
                      <input
                        value={survey.fullName}
                        onChange={(e) => set({ fullName: e.target.value })}
                        placeholder="Ex: João da Silva"
                        maxLength={80}
                        autoComplete="name"
                        aria-invalid={Boolean(touched && errors.fullName)}
                        className={inputCls(Boolean(touched && errors.fullName))}
                      />
                    </Field>

                    <Field
                      label="E-mail ou telefone (WhatsApp)"
                      required
                      error={touched ? errors.contact : undefined}
                    >
                      <input
                        value={survey.contact}
                        onChange={(e) => set({ contact: e.target.value })}
                        placeholder="voce@email.com ou (11) 90000-0000"
                        maxLength={120}
                        autoComplete="email"
                        aria-invalid={Boolean(touched && errors.contact)}
                        className={inputCls(Boolean(touched && errors.contact))}
                      />
                    </Field>

                    <Field label="É sua primeira compra no Shadow? (opcional)">
                      <div className="flex gap-2">
                        <Toggle active={survey.firstTime === "sim"} onClick={() => set({ firstTime: "sim" })}>
                          Sim, é a primeira
                        </Toggle>
                        <Toggle active={survey.firstTime === "nao"} onClick={() => set({ firstTime: "nao" })}>
                          Já sou cliente
                        </Toggle>
                      </div>
                    </Field>

                    <Field
                      label="Alguém te indicou? (opcional)"
                      error={touched ? errors.referrer : undefined}
                    >
                      <div className="flex gap-2">
                        <Toggle active={survey.referred === "sim"} onClick={() => set({ referred: "sim" })}>
                          Sim
                        </Toggle>
                        <Toggle active={survey.referred === "nao"} onClick={() => set({ referred: "nao", referrer: "" })}>
                          Não
                        </Toggle>
                      </div>
                      {survey.referred === "sim" && (
                        <input
                          value={survey.referrer}
                          onChange={(e) => set({ referrer: e.target.value })}
                          placeholder="Apelido, @user do Telegram ou código de indicação"
                          maxLength={60}
                          className={cn("mt-2", inputCls(Boolean(touched && errors.referrer)))}
                        />
                      )}
                    </Field>

                    <Field label="Como você conheceu o Shadow?">
                      <div className="flex flex-wrap gap-2">
                        {SOURCES.map((s) => (
                          <Toggle key={s} active={survey.source === s} onClick={() => set({ source: s })}>
                            {s}
                          </Toggle>
                        ))}
                      </div>
                    </Field>

                    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border bg-background/50 p-3">
                      <input
                        type="checkbox"
                        checked={survey.consent}
                        onChange={(e) => set({ consent: e.target.checked })}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[color:var(--neon,#22c55e)]"
                      />
                      <span className="font-mono text-[11px] leading-relaxed text-muted-foreground">
                        Autorizo o Shadow a tratar meus dados (nome e contato) para processar esta compra, enviar os
                        dados de acesso e prestar suporte, conforme a{" "}
                        <Link to="/privacidade" className="text-neon underline underline-offset-2">
                          Política de Privacidade
                        </Link>{" "}
                        e a LGPD (Lei 13.709/2018). Posso pedir exclusão a qualquer momento pelo suporte.
                      </span>
                    </label>
                    {touched && errors.consent && (
                      <p className="flex items-center gap-1.5 font-mono text-[11px] text-danger">
                        <AlertTriangle className="h-3.5 w-3.5" /> {errors.consent}
                      </p>
                    )}

                    {saveError && (
                      <p className="flex items-center gap-1.5 font-mono text-[11px] text-danger">
                        <AlertTriangle className="h-3.5 w-3.5" /> {saveError}
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={confirmSurvey}
                      disabled={saving}
                      className="inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-neon text-sm font-bold text-neon-foreground shadow-lg shadow-neon/20 transition hover:opacity-90 disabled:opacity-60"
                    >
                      {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
                      {saving ? "Salvando…" : "Salvar e continuar para o pagamento"}
                    </button>
                  </div>
                )}
              </section>

              {/* Passo 2 — pagamento */}
              <section
                id="pagamento-step"
                className={cn(
                  "scroll-mt-6 rounded-2xl border bg-card/60 p-5 transition sm:p-6",
                  confirmed ? "border-neon/40 shadow-lg shadow-neon/5" : "border-border opacity-80",
                )}
              >
                <StepHeader n={2} title="Como você quer pagar?" subtitle="Pagamento via Pix no ambiente seguro do Mercado Pago." />

                <div className="mt-4">
                  <div className="flex flex-col rounded-2xl border border-sky-500/40 bg-sky-500/5 p-5">
                    <div className="flex items-center gap-3">
                      <div className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-xl border border-sky-500/15 bg-white">
                        <img src="/assets/logo-mercadopago-maintenance.png" alt="" width={40} height={40} className="size-10" />
                      </div>
                      <div>
                        <p className="font-semibold text-foreground">Mercado Pago</p>
                        <p className="text-xs text-muted-foreground">Pix — aprovação na hora</p>
                      </div>
                    </div>
                    <p className="mt-4 text-xl font-bold tracking-tight text-foreground">
                      {current ? brl(current.amount) : "—"}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Você paga no ambiente seguro do Mercado Pago e a licença é liberada automaticamente após a confirmação.
                    </p>
                    <button
                      type="button"
                      disabled={!confirmed || paying}
                      onClick={() => void payWithMercadoPago()}
                      className="mt-4 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-sky-600 px-3 text-sm font-bold text-white shadow-lg shadow-sky-600/20 transition-colors hover:bg-sky-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {paying ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <ExternalLink className="size-4" aria-hidden="true" />
                      )}
                      {paying ? "Abrindo Mercado Pago…" : "Pagar com Mercado Pago"}
                    </button>
                    {!confirmed && (
                      <p className="mt-2 text-xs text-muted-foreground">Conclua o cadastro acima para pagar.</p>
                    )}
                  </div>
                </div>
              </section>
            </div>

            <aside className="space-y-4 lg:sticky lg:top-6 lg:self-start">
              <div className="overflow-hidden rounded-2xl border border-neon/20 bg-gradient-to-b from-card to-card/40 p-5 shadow-lg shadow-neon/5">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Resumo do pedido</p>
                <p className="mt-2 font-display text-xl font-bold">
                  {current?.plan_name ?? current?.plan_slug ?? "Plano Shadow"}
                </p>
                {current && (
                  <p className="mt-1 font-display text-3xl font-extrabold text-neon">
                    {brl(current.amount)}
                  </p>
                )}
                {(() => {
                  const p = current?.price;
                  if (!p) return null;
                  const noAddons = !p.include_server && !p.add_signer;
                  const saved = noAddons && p.base > p.total ? +(p.base - p.total).toFixed(2) : 0;
                  if (!p.coupon_code && p.cashback <= 0 && saved <= 0) return null;
                  return (
                    <div className="mt-3 space-y-1.5 border-t border-border/50 pt-3">
                      {saved > 0 && (
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">Preço normal</span>
                          <span className="text-muted-foreground line-through">{brl(p.base)}</span>
                        </div>
                      )}
                      {p.pix_discount > 0 && (
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">Pix à vista</span>
                          <span className="font-semibold text-neon">−{brl(p.pix_discount)}</span>
                        </div>
                      )}
                      {p.coupon_code && (
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">Cupom aplicado</span>
                          <span className="rounded bg-neon/15 px-1.5 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wide text-neon">
                            {p.coupon_code}
                          </span>
                        </div>
                      )}
                      {p.cashback > 0 && (
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-muted-foreground">Cashback usado</span>
                          <span className="font-semibold text-neon">−{brl(p.cashback)}</span>
                        </div>
                      )}
                      {saved > 0 && (
                        <div className="flex items-center justify-between border-t border-border/40 pt-1.5 text-xs">
                          <span className="font-semibold text-foreground">Você economiza</span>
                          <span className="font-bold text-neon">{brl(saved)}</span>
                        </div>
                      )}
                    </div>
                  );
                })()}
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(order);
                      toast.success("Número do pedido copiado!");
                    } catch {
                      toast.error("Não foi possível copiar. Selecione e copie manualmente.");
                    }
                  }}
                  className="group mt-3 flex items-center gap-1.5 font-mono text-[10px] text-muted-foreground transition-colors hover:text-foreground"
                  title="Copiar número do pedido (para enviar junto com o comprovante)"
                >
                  Pedido #{order.slice(0, 8)}
                  <Copy className="h-3 w-3 opacity-60 group-hover:opacity-100" />
                </button>
              </div>

              <ul className="space-y-3 rounded-2xl border border-border bg-card/40 p-5">
                <Perk icon={Zap}>Liberação automática após a confirmação do pagamento</Perk>
                <Perk icon={BadgeCheck}>Os dados de acesso aparecem no seu painel após a confirmação</Perk>
                <Perk icon={ShieldCheck}>Ambiente seguro — não guardamos dados de cartão</Perk>
                <Perk icon={Sparkles}>Suporte humano no Telegram 7 dias por semana</Perk>
              </ul>

              {/* Garantia — reforço de confiança no momento do pagamento */}
              <div className="rounded-2xl border border-neon/30 bg-neon/5 p-5">
                <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-neon">
                  <ShieldCheck className="h-4 w-4" /> Garantia de 7 dias
                </p>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  Se a licença não for entregue, você solicita o reembolso direto pelo painel. O pagamento acontece no Mercado Pago — o Shadow nunca guarda os dados do seu cartão.
                </p>
              </div>

              {/* Upsell honesto p/ quem está comprando o plano mensal */}
              {current?.plan_slug === "login-30d" && (
                <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-primary">Upgrade sugerido</p>
                  <p className="mt-1.5 text-sm font-semibold text-foreground">
                    Vitalício por {brl(PLAN_PRICES["login-lifetime"].amount)} — pagamento único
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Custa o mesmo que {Math.ceil(PLAN_PRICES["login-lifetime"].amount / PLAN_PRICES["login-30d"].amount)} meses do plano mensal, mas você paga uma vez só, sem renovação, e recebe as atualizações 4.6+ pra sempre.
                  </p>
                  <Link
                    to="/planos"
                    className="mt-3 inline-flex items-center gap-1.5 font-mono text-[11px] font-bold uppercase tracking-wider text-primary underline-offset-4 hover:underline"
                  >
                    Ver o plano Vitalício <ExternalLink className="h-3.5 w-3.5" />
                  </Link>
                </div>
              )}
            </aside>
          </div>
        )}
      </div>
    </main>
  );
}

function inputCls(invalid: boolean) {
  return cn(
    "w-full rounded-xl border bg-background/60 px-4 py-3 text-sm text-foreground outline-none transition placeholder:text-muted-foreground/50",
    invalid
      ? "border-danger/70 focus:border-danger focus:ring-2 focus:ring-danger/20"
      : "border-border focus:border-neon focus:ring-4 focus:ring-neon/10",
  );
}

function StepHeader({ n, title, subtitle, done }: { n: number; title: string; subtitle: string; done?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-full border text-sm font-bold transition",
          done ? "border-neon bg-neon/15 text-neon" : "border-border text-muted-foreground",
        )}
      >
        {done ? <CheckCircle2 className="h-4 w-4" /> : n}
      </span>
      <div>
        <h2 className="font-display text-lg font-bold tracking-tight">{title}</h2>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
    </div>
  );
}

function Field({
  label,
  required,
  error,
  children,
}: {
  label: string;
  required?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold text-foreground/80">
        {label} {required && <span className="text-neon">*</span>}
      </p>
      {children}
      {error && (
        <p className="mt-1 flex items-center gap-1.5 font-mono text-[11px] text-danger">
          <AlertTriangle className="h-3.5 w-3.5" /> {error}
        </p>
      )}
    </div>
  );
}

function Toggle({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-xl border px-4 py-2.5 text-xs font-semibold transition",
        active
          ? "border-neon bg-neon/10 text-neon shadow-sm shadow-neon/20"
          : "border-border bg-background/50 text-muted-foreground hover:border-neon/40 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-full border border-neon/20 bg-neon/5 px-2.5 py-1 text-[11px] font-medium text-foreground/80">
      {children}
    </span>
  );
}

function TrustChip({ icon: Icon, children }: { icon: typeof Zap; children: React.ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card/60 px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
      <Icon className="h-3.5 w-3.5 text-neon" />
      {children}
    </span>
  );
}

function Perk({ icon: Icon, children }: { icon: typeof Zap; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5 text-xs leading-relaxed text-muted-foreground">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-neon" />
      <span>{children}</span>
    </li>
  );
}
