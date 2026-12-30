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
import { PaymentTestModeBanner } from "@/components/PaymentTestModeBanner";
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
    if (seed) setSurvey({ ...EMPTY, ...seed, consent: false });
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
    } catch (e) {
      setSaveError((e as Error)?.message ?? "Falha ao salvar o cadastro.");
    }
    setSaving(false);
  }

  return (
    <main className="min-h-screen bg-background">
      <PaymentTestModeBanner anyProviderActive={true} />

      <div className="mx-auto w-full max-w-5xl px-4 py-8">
        <Link
          to="/planos"
          className="mb-6 inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground transition hover:text-foreground"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Voltar aos planos
        </Link>

        <header className="mb-6">
          <h1 className="font-display text-3xl font-bold tracking-tight">Pagamento seguro</h1>
          <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5 text-neon" /> Processado pelo Mercado Pago — o Shadow nunca
            guarda dados do seu cartão.
          </p>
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
              <section className="rounded-xl border border-border bg-card/60 p-4 sm:p-5">
                <StepHeader
                  n={1}
                  title="Cadastro rápido"
                  subtitle="Leva 30 segundos e garante o envio dos dados de acesso após a compra."
                  done={confirmed}
                />

                {confirmed ? (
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
                    <button
                      type="button"
                      onClick={() => setConfirmed(false)}
                      className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      editar
                    </button>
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
                      className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-neon px-4 py-2.5 font-mono text-xs font-bold uppercase tracking-wider text-background transition hover:opacity-90 disabled:opacity-60 sm:w-auto"
                    >
                      {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                      Continuar para o pagamento
                    </button>
                  </div>
                )}
              </section>

              {/* Passo 2 — pagamento */}
              <section className="rounded-2xl border border-border bg-card/60 p-4 sm:p-5">
                <StepHeader n={2} title="Como você quer pagar?" subtitle="Pagamento via Pix no ambiente seguro do Mercado Pago." />

                <div className="mt-4">
                  <div className="flex flex-col rounded-xl border border-sky-500/40 bg-sky-500/5 p-4">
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
                      className="mt-4 flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-sky-600 px-3 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-sky-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-500 disabled:cursor-not-allowed disabled:opacity-60"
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
              <div className="rounded-xl border border-border bg-card/60 p-4">
                <p className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Resumo do pedido</p>
                <p className="mt-2 font-display text-lg font-bold">
                  {current?.plan_name ?? current?.plan_slug ?? "Plano Shadow"}
                </p>
                {current && (
                  <p className="mt-1 font-mono text-2xl font-bold text-neon">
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

              <ul className="space-y-2.5 rounded-xl border border-border bg-card/40 p-4">
                <Perk icon={Zap}>Liberação automática após a confirmação do pagamento</Perk>
                <Perk icon={BadgeCheck}>Os dados de acesso aparecem no seu painel após a confirmação</Perk>
                <Perk icon={ShieldCheck}>Ambiente seguro — não guardamos dados de cartão</Perk>
                <Perk icon={Sparkles}>Suporte humano no Telegram 7 dias por semana</Perk>
              </ul>

              {/* Garantia — reforço de confiança no momento do pagamento */}
              <div className="rounded-xl border border-neon/30 bg-neon/5 p-4">
                <p className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-wider text-neon">
                  <ShieldCheck className="h-4 w-4" /> Garantia de 7 dias
                </p>
                <p className="mt-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
                  Se a licença não for entregue, você solicita o reembolso direto pelo painel. O pagamento acontece no Mercado Pago — o Shadow nunca guarda os dados do seu cartão.
                </p>
              </div>

              {/* Upsell honesto p/ quem está comprando o plano mensal */}
              {current?.plan_slug === "login-30d" && (
                <div className="rounded-xl border border-primary/30 bg-primary/5 p-4">
                  <p className="font-mono text-[10px] uppercase tracking-wider text-primary">// upgrade sugerido</p>
                  <p className="mt-1.5 text-sm font-semibold text-foreground">
                    Vitalício por {brl(PLAN_PRICES["login-lifetime"].amount)} — pagamento único
                  </p>
                  <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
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
    "w-full rounded-md border bg-background px-3 py-2 font-mono text-xs outline-none transition",
    invalid ? "border-danger focus:border-danger" : "border-border focus:border-neon",
  );
}

function StepHeader({ n, title, subtitle, done }: { n: number; title: string; subtitle: string; done?: boolean }) {
  return (
    <div className="flex items-start gap-3">
      <span
        className={cn(
          "flex h-6 w-6 shrink-0 items-center justify-center rounded-full border font-mono text-[11px]",
          done ? "border-neon bg-neon/15 text-neon" : "border-border text-muted-foreground",
        )}
      >
        {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : n}
      </span>
      <div>
        <h2 className="font-display text-base font-bold tracking-tight">{title}</h2>
        <p className="font-mono text-[11px] text-muted-foreground">{subtitle}</p>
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
      <p className="mb-1.5 font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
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
        "rounded-md border px-3 py-1.5 font-mono text-[11px] transition",
        active
          ? "border-neon bg-neon/10 text-neon"
          : "border-border bg-background text-muted-foreground hover:border-muted-foreground/50",
      )}
    >
      {children}
    </button>
  );
}

function Chip({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded border border-border bg-muted/20 px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
      {children}
    </span>
  );
}

function Perk({ icon: Icon, children }: { icon: typeof Zap; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2 font-mono text-[11px] leading-relaxed text-muted-foreground">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-neon" />
      <span>{children}</span>
    </li>
  );
}
