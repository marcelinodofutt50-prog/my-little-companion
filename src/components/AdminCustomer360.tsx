import { useEffect, useMemo, useRef, useState } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { LicensePauseControls } from "@/components/LicensePauseControls";
import { useServerFn } from "@tanstack/react-start";
import {
  adminCustomer360,
  adminExtendLicense,
  adminRevokeLicense,
  adminHealLicenseLogin,
} from "@/lib/admin.functions";
import { adminAddManualSale, adminDeleteManualSale } from "@/lib/manual-sales.functions";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Copy,
  ShieldCheck,
  Wallet,
  Ticket,
  KeySquare,
  RefreshCw,
  AlertTriangle,
  Info,
  Star,
  Repeat,
  Gift,
  Smartphone,
  Clock,
  CalendarPlus,
  Ban,
  Wrench,
  KeyRound,
  Loader2,
  History,
} from "lucide-react";
import { staffListLicenseAudit } from "@/lib/license-audit.functions";
import { staffRenewClientServer } from "@/lib/support-server-renewal.functions";
import { toast } from "sonner";
import { CustomerImportantMedia } from "@/components/admin/CustomerImportantMedia";
import { CustomerPurchaseRecords } from "@/components/admin/CustomerPurchaseRecords";
import { CustomerRoleManager } from "@/components/admin/CustomerRoleManager";
import { CustomerReceipts } from "@/components/admin/CustomerReceipts";
import { LicensePinReveal } from "@/components/admin/LicensePinReveal";
import { LicensePasswordSyncDialog } from "@/components/admin/LicensePasswordSyncDialog";


const brl = (v: number) => `R$ ${Number(v || 0).toFixed(2).replace(".", ",")}`;
const dt = (v?: string | null) => (v ? new Date(v).toLocaleString("pt-BR") : "—");
const d = (v?: string | null) => (v ? new Date(v).toLocaleDateString("pt-BR") : "—");

function Stat({
  label,
  value,
  icon: Icon,
  hint,
}: {
  label: string;
  value: string;
  icon: any;
  hint?: string;
}) {
  return (
    <div className="rounded-xl border border-border/60 bg-card/60 p-3">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
        <Icon className="h-3 w-3" /> {label}
      </div>
      <div className="mt-1 font-mono text-lg tabular-nums">{value}</div>
      {hint && <div className="mt-0.5 text-[10px] text-muted-foreground">{hint}</div>}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: number; children: React.ReactNode }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</h4>
        {typeof count === "number" && (
          <Badge variant="secondary" className="h-4 px-1.5 text-[10px]">
            {count}
          </Badge>
        )}
      </div>
      <div className="space-y-1.5">{children}</div>
    </div>
  );
}

const empty = <p className="text-xs text-muted-foreground">Nada por aqui.</p>;

function CopyLine({ value, label }: { value?: string | null; label: string }) {
  if (!value) return null;
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(value);
        toast.success(`${label} copiado`);
      }}
      className="inline-flex max-w-full items-center gap-1 truncate rounded px-1 font-mono text-[11px] text-muted-foreground hover:text-foreground"
      title={`Copiar ${label}`}
    >
      <Copy className="h-3 w-3 shrink-0" /> <span className="truncate">{value}</span>
    </button>
  );
}

/** Ações rápidas de uma licença direto na ficha do cliente. */
const AUDIT_LABEL: Record<string, string> = {
  password_change: "Senha alterada",
  coupon_server_renewal: "Renovação de servidor (cupom)",
  coupon_license_days: "Dias de licença (cupom)",
  extend: "Licença estendida",
  license_extend: "Licença estendida",
  revoke: "Licença revogada",
  license_revoke: "Licença revogada",
  heal: "Login recriado no painel",
  login_heal: "Login recriado no painel",
  pause: "Licença pausada",
  resume: "Licença retomada",
};
const auditLabel = (t: string) => AUDIT_LABEL[t] ?? String(t || "evento").replace(/_/g, " ");

/** Histórico de auditoria de uma licença (lazy, read-only). */
function LicenseHistory({ licenseId }: { licenseId: string }) {
  const listFn = useServerFn(staffListLicenseAudit);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [events, setEvents] = useState<any[] | null>(null);

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (next && events === null) {
      setLoading(true);
      try {
        const r: any = await listFn({ data: { licenseId, limit: 30 } });
        setEvents(r?.ok ? r.events : []);
      } catch {
        setEvents([]);
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <div className="mt-2 border-t border-border/40 pt-2">
      <button
        onClick={toggle}
        className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground transition-colors hover:text-foreground"
      >
        <History className="h-3 w-3" /> Histórico {open ? "▲" : "▼"}
      </button>
      {open && (
        <div className="mt-2 space-y-1.5">
          {loading ? (
            <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" /> Carregando…
            </div>
          ) : !events || events.length === 0 ? (
            <div className="text-[11px] text-muted-foreground/70">Sem eventos registrados.</div>
          ) : (
            events.map((e: any) => (
              <div key={e.id} className="rounded border border-border/40 bg-background/40 px-2 py-1.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{auditLabel(e.event_type)}</span>
                  <span className="shrink-0 text-muted-foreground">{d(e.created_at)}</span>
                </div>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  {e.actor_kind || "sistema"}
                  {e.actor?.display_name || e.actor?.email ? ` · ${e.actor.display_name || e.actor.email}` : ""}
                  {e.panel ? ` · ${e.panel}` : ""}
                </div>
                {e.reason ? <div className="mt-0.5 text-[10px] text-muted-foreground">{e.reason}</div> : null}
                {e.expires_before || e.expires_after ? (
                  <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">
                    venc: {e.expires_before ? d(e.expires_before) : "—"} → {e.expires_after ? d(e.expires_after) : "—"}
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

function LicenseActions({ license, userId, onDone }: { license: any; userId: string | null; onDone: () => void | Promise<void> }) {
  const extendFn = useServerFn(adminExtendLicense);
  const revokeFn = useServerFn(adminRevokeLicense);
  const healFn = useServerFn(adminHealLicenseLogin);
  const renewFn = useServerFn(staffRenewClientServer);
  const [busy, setBusy] = useState<string | null>(null);
  const [days, setDays] = useState("");
  const [pwOpen, setPwOpen] = useState(false);

  const base = () => {
    const exp = license.expires_at ? new Date(license.expires_at) : null;
    return exp && exp.getTime() > Date.now() ? exp : new Date();
  };

  const run = async (key: string, fn: () => Promise<any>, okMsg: string) => {
    setBusy(key);
    try {
      const res: any = await fn();
      if (res?.warning) toast.warning("Salvo com ressalva", { description: String(res.warning) });
      // Surfaça a mensagem rica do servidor (ex.: heal avisa "senha mudou — use a
      // nova" ou "use o IP X no BTmob"). Sem ela, o staff repassava credencial
      // desatualizada e gerava ticket de "licença não existe".
      else toast.success(okMsg, res?.message ? { description: String(res.message), duration: 12000 } : undefined);
      await onDone();
    } catch (e: any) {
      toast.error("Não deu certo", { description: e?.message ?? String(e) });
    } finally {
      setBusy(null);
    }
  };

  const extend = (n: number) => {
    const target = new Date(base().getTime() + n * 86400000);
    return run(
      `ext-${n}`,
      () => extendFn({ data: { licenseId: license.id, newExpireDate: target.toISOString().slice(0, 10) } }),
      `Licença estendida em ${n} dia(s) — vence ${target.toLocaleDateString("pt-BR")}`,
    );
  };

  return (
    <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-border/40 pt-2">
      {[7, 15, 30].map((n) => (
        <Button
          key={n}
          size="sm"
          variant="outline"
          disabled={busy !== null}
          className="h-6 gap-1 px-2 text-[10px]"
          onClick={() => void extend(n)}
        >
          {busy === `ext-${n}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <CalendarPlus className="h-3 w-3" />}
          +{n}d
        </Button>
      ))}
      <div className="flex items-center gap-1">
        <Input
          value={days}
          onChange={(e) => setDays(e.target.value.replace(/\D/g, "").slice(0, 4))}
          placeholder="dias"
          inputMode="numeric"
          className="h-6 w-14 px-1.5 text-[11px]"
          onKeyDown={(e) => {
            if (e.key === "Enter" && Number(days) > 0 && busy === null) {
              e.preventDefault();
              void extend(Number(days)).then(() => setDays(""));
            }
          }}
        />
        <Button
          size="sm"
          variant="secondary"
          disabled={busy !== null || !(Number(days) > 0)}
          className="h-6 px-2 text-[10px]"
          onClick={() => void extend(Number(days)).then(() => setDays(""))}
        >
          {busy === `ext-${Number(days)}` ? <Loader2 className="h-3 w-3 animate-spin" /> : "Aplicar"}
        </Button>
      </div>
      {!license.is_trial && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy !== null || !userId}
          className="h-6 gap-1 px-2 text-[10px]"
          title="Ajusta o servidor para as datas atuais e empurra pro painel (BTmob). Funciona aqui pela ficha, sem precisar de um chat aberto."
          onClick={() => {
            if (!userId) return;
            void run("renew", () => renewFn({ data: { userId, licenseId: license.id } }), "Servidor renovado");
          }}
        >
          {busy === "renew" ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
          Renovar servidor
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        disabled={busy !== null}
        className="h-6 gap-1 px-2 text-[10px]"
        onClick={() =>
          void run("heal", () => healFn({ data: { licenseId: license.id } }), "Login recriado no painel")
        }
      >
        {busy === "heal" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wrench className="h-3 w-3" />}
        Corrigir login
      </Button>
      <Button
        size="sm"
        variant="outline"
        disabled={busy !== null}
        className="h-6 gap-1 px-2 text-[10px]"
        onClick={() => setPwOpen(true)}
      >
        <KeyRound className="h-3 w-3" /> Senha
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy !== null}
        className="h-6 gap-1 px-2 text-[10px] text-destructive hover:text-destructive"
        onClick={() => {
          if (!confirm("Revogar esta licença? O cliente perde o acesso imediatamente.")) return;
          void run("revoke", () => revokeFn({ data: { licenseId: license.id } }), "Licença revogada");
        }}
      >
        {busy === "revoke" ? <Loader2 className="h-3 w-3 animate-spin" /> : <Ban className="h-3 w-3" />}
        Revogar
      </Button>

      <LicensePasswordSyncDialog license={license} open={pwOpen} onOpenChange={setPwOpen} onDone={onDone} />
    </div>
  );
}



export function AdminCustomer360({
  userId,
  onClose,
  onOpenThread,
}: {
  userId: string | null;
  onClose: () => void;
  onOpenThread?: (threadId: string) => void;
}) {
  const load = useServerFn(adminCustomer360);
  const addSaleFn = useServerFn(adminAddManualSale);
  const delSaleFn = useServerFn(adminDeleteManualSale);
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const requestId = useRef(0);
  const [saleAmount, setSaleAmount] = useState("");
  const [saleLabel, setSaleLabel] = useState("");
  const [saleSource, setSaleSource] = useState("cakto");
  const [savingSale, setSavingSale] = useState(false);

  const fetchData = async (uid: string) => {
    const request = ++requestId.current;
    setLoading(true);
    setLoadError(null);
    try {
      const result = await load({ data: { userId: uid } });
      if (request !== requestId.current) return;
      if (!result || !Array.isArray(result.licenses) || !Array.isArray(result.orders)) {
        throw new Error("Não foi possível carregar a ficha. Tente novamente.");
      }
      setData(result);
    } catch (e: any) {
      if (request !== requestId.current) return;
      setLoadError("Não foi possível carregar a ficha. Tente novamente.");
      toast.error("Falha ao carregar ficha");
    } finally {
      if (request === requestId.current) setLoading(false);
    }
  };

  const addManualSale = async () => {
    if (!userId) return;
    const amount = Number(String(saleAmount).replace(",", "."));
    if (!Number.isFinite(amount) || amount <= 0) return toast.error("Informe um valor válido.");
    if (!saleLabel.trim()) return toast.error("Informe o plano/descrição da venda.");
    setSavingSale(true);
    try {
      await addSaleFn({ data: { userId, amount, label: saleLabel.trim(), source: saleSource.trim() || "externo" } });
      toast.success("Venda externa registrada — já conta no gasto.");
      setSaleAmount(""); setSaleLabel("");
      await fetchData(userId);
    } catch (e: any) {
      toast.error("Falha ao registrar: " + (e?.message || "erro"));
    } finally {
      setSavingSale(false);
    }
  };

  const removeManualSale = async (id: string) => {
    if (!userId) return;
    try {
      await delSaleFn({ data: { id } });
      toast.success("Venda removida.");
      await fetchData(userId);
    } catch (e: any) {
      toast.error("Falha ao remover: " + (e?.message || "erro"));
    }
  };

  useEffect(() => {
    setData(null);
    if (!userId) {
      requestId.current++;
      return;
    }
    fetchData(userId);
    return () => { requestId.current++; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const copy = (t: string) => {
    navigator.clipboard.writeText(t);
    toast.success("Copiado");
  };

  const isActive = (l: any) =>
    !l.revoked && !l.disabled_at && !l.suspended_at && (!l.expires_at || new Date(l.expires_at) > new Date());

  const fullReport = useMemo(() => {
    if (!data) return "";
    const s = data.summary ?? {};
    return [
      `FICHA DO CLIENTE`,
      `Nome: ${data.profile?.display_name || data.profile?.full_name || "—"}`,
      `E-mail: ${data.profile?.email ?? "—"}`,
      `Cliente desde: ${d(s.firstSeen)} · Risco: ${s.riskLevel} · Confiança: ${s.trustScore ?? "—"}`,
      `Financeiro: ${brl(s.totalSpent)} em ${s.paidOrdersCount}/${s.ordersCount} pedido(s) · ticket médio ${brl(s.ticketMedio)} · cashback ${brl(s.cashbackBalance)}`,
      s.subscriptionStatus
        ? `Assinatura: ${s.subscriptionPlan} (${s.subscriptionStatus}) renova ${d(s.subscriptionRenewsAt)}`
        : `Assinatura: nenhuma ativa`,
      `Licenças ativas: ${s.activeLicensesCount}/${s.licensesCount}${s.nextExpiry ? ` · próxima vence ${d(s.nextExpiry)}` : ""}`,
      ...(data.licenses ?? [])
        .filter(isActive)
        .map((l: any) => `  - ${l.yaarsa_email} · ${l.plan_slug} · ${l.panel} · vence ${d(l.expires_at)}${l.is_trial ? " · trial" : ""}`),
      `Fidelidade: ${s.loyaltyPoints} ponto(s) · tier ${s.vipTier ?? "—"} · indicações válidas ${s.referralsValid}`,
      `Suporte: ${s.openThreads} ticket(s) aberto(s) · reembolsos pendentes ${s.pendingRefunds}`,
      (data.alerts ?? []).length ? `Alertas:` : "",
      ...(data.alerts ?? []).map((a: any) => `  ! ${a.text}`),
    ]
      .filter(Boolean)
      .join("\n");
  }, [data]);

  const s = data?.summary ?? {};

  return (
    <Sheet open={!!userId} onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="z-[70] w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader className="text-left">
          <SheetTitle className="font-mono text-base">
            {data?.profile?.display_name || data?.profile?.full_name || "Ficha do cliente"}
          </SheetTitle>
          <SheetDescription className="break-all font-mono text-xs">
            {data?.profile?.email ?? userId}
          </SheetDescription>
        </SheetHeader>

        {loadError && (
          <div className="mt-4 space-y-3" role="alert">
            <p className="text-sm text-destructive">{loadError}</p>
            <Button variant="outline" size="sm" disabled={loading} onClick={() => userId && void fetchData(userId)}>
              <RefreshCw className="mr-2 h-3 w-3" /> Tentar novamente
            </Button>
          </div>
        )}
        <ErrorBoundary key={userId} name="Ficha do cliente" fallback={
          <div className="mt-4 space-y-3" role="alert">
            <p className="text-sm text-destructive">Não foi possível exibir a ficha deste cliente.</p>
            <Button variant="outline" size="sm" onClick={onClose}>Fechar ficha</Button>
          </div>
        }>
        {loading && !data ? (
          <div className="mt-4 space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-14 w-full" />
            ))}
          </div>
        ) : data ? (
          <div className="mt-4 space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              {(data.roles ?? []).map((r: string) => (
                <Badge key={r} variant={r === "admin" ? "default" : "secondary"} className="text-[10px] uppercase">
                  {r}
                </Badge>
              ))}
              {s.vipTier && (
                <Badge variant="outline" className="gap-1 text-[10px] uppercase">
                  <Star className="h-3 w-3" /> {s.vipTier}
                </Badge>
              )}
              <Badge
                variant="outline"
                className={`text-[10px] uppercase ${
                  s.riskLevel === "alto"
                    ? "border-destructive/50 text-destructive"
                    : s.riskLevel === "médio"
                      ? "border-amber-500/50 text-amber-500"
                      : "border-border/60 text-muted-foreground"
                }`}
              >
                risco {s.riskLevel}
              </Badge>
              <div className="ml-auto flex items-center gap-1">
                <Button size="sm" variant="ghost" className="h-6 gap-1 px-2 text-[11px]" onClick={() => copy(data.profile?.email ?? "")}>
                  <Copy className="h-3 w-3" /> e-mail
                </Button>
                <Button size="sm" variant="outline" className="h-6 gap-1 px-2 text-[11px]" onClick={() => copy(fullReport)}>
                  <Copy className="h-3 w-3" /> ficha
                </Button>
                <Button size="sm" variant="ghost" className="h-6 gap-1 px-2 text-[11px]" onClick={() => userId && fetchData(userId)}>
                  <RefreshCw className={`h-3 w-3 ${loading ? "animate-spin" : ""}`} />
                </Button>
              </div>
            </div>

            {(data.alerts ?? []).length > 0 && (
              <div className="space-y-1">
                {data.alerts.map((a: any, i: number) => (
                  <div
                    key={i}
                    className={`flex items-start gap-2 rounded-lg border p-2 text-[11px] ${
                      a.level === "bad"
                        ? "border-destructive/40 bg-destructive/5 text-destructive"
                        : a.level === "warn"
                          ? "border-amber-500/40 bg-amber-500/5 text-amber-500"
                          : "border-border/60 bg-card/40 text-muted-foreground"
                    }`}
                  >
                    {a.level === "info" ? (
                      <Info className="mt-0.5 h-3 w-3 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                    )}
                    <span>{a.text}</span>
                  </div>
                ))}
              </div>
            )}

            <Tabs defaultValue="resumo">
              <TabsList className="grid w-full grid-cols-6">
                <TabsTrigger value="resumo" className="text-[11px]">Resumo</TabsTrigger>
                <TabsTrigger value="licencas" className="text-[11px]">Licenças</TabsTrigger>
                <TabsTrigger value="financeiro" className="text-[11px]">Financeiro</TabsTrigger>
                <TabsTrigger value="suporte" className="text-[11px]">Suporte</TabsTrigger>
                <TabsTrigger value="comprovantes" className="text-[11px]">Comprovantes</TabsTrigger>
                <TabsTrigger value="registro" className="text-[11px]">Registro</TabsTrigger>
              </TabsList>

              <TabsContent value="resumo" className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Stat label="Gasto total" value={brl(s.totalSpent)} icon={Wallet} hint={`ticket médio ${brl(s.ticketMedio)}`} />
                  <Stat label="Cashback" value={brl(s.cashbackBalance)} icon={Wallet} />
                  <Stat
                    label="Licenças ativas"
                    value={`${s.activeLicensesCount}/${s.licensesCount}`}
                    icon={ShieldCheck}
                    hint={s.nextExpiry ? `vence ${d(s.nextExpiry)}` : undefined}
                  />
                  <Stat label="Tickets abertos" value={String(s.openThreads)} icon={Ticket} />
                  <Stat label="Pontos" value={String(s.loyaltyPoints)} icon={Star} hint={s.vipTier ?? undefined} />
                  <Stat
                    label="Assinatura"
                    value={s.subscriptionStatus ?? "—"}
                    icon={Repeat}
                    hint={s.subscriptionRenewsAt ? `renova ${d(s.subscriptionRenewsAt)}` : undefined}
                  />
                  <Stat label="Play Protect" value={String(s.activePlayProtectCount ?? 0)} icon={Smartphone} />
                  <Stat label="Indicações" value={String(s.referralsValid ?? 0)} icon={KeySquare} />
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Cliente desde {dt(s.firstSeen)} · {s.paidOrdersCount} pedido(s) pago(s) de {s.ordersCount}
                  {s.lastOrderAt ? ` · último pedido ${d(s.lastOrderAt)} (${s.lastOrderStatus})` : ""}
                </p>

                <Section title="Identificação">
                  <div className="space-y-2">
                    <div className="space-y-1 rounded-lg border border-border/60 bg-card/40 p-2">
                      <CopyLine value={data.profile?.email} label="E-mail" />
                      <CopyLine value={userId} label="ID do usuário" />
                      <CopyLine value={data.profile?.referral_code} label="Código de indicação" />
                      <p className="text-[10px] text-muted-foreground">
                        Confiança: {s.trustScore ?? "—"} · Reputação: {data.profile?.reputation_score ?? "—"}
                      </p>
                    </div>
                    {userId && <CustomerRoleManager userId={userId} />}
                  </div>
                </Section>

                {userId && (
                  <Section title="Mídias importantes">
                    <CustomerImportantMedia userId={userId} onOpenThread={onOpenThread} />
                  </Section>
                )}

                <Section title="Antifraude / testes" count={(data.fraud ?? []).length}>
                  {(data.fraud ?? []).length === 0 && (data.trials ?? []).length === 0
                    ? empty
                    : (
                      <>
                        {(data.fraud ?? []).map((f: any) => (
                          <div key={f.id} className="rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono">{f.decision ?? "—"} · score {f.score ?? "?"}</span>
                              <span className="text-[10px] text-muted-foreground">{d(f.created_at)}</span>
                            </div>
                            {Array.isArray(f.reasons) && f.reasons.length > 0 && (
                              <div className="mt-0.5 text-[10px] text-muted-foreground">{f.reasons.join(", ")}</div>
                            )}
                          </div>
                        ))}
                        {(data.trials ?? []).map((t: any, i: number) => (
                          <div key={i} className="flex items-center gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-[11px] text-muted-foreground">
                            <Clock className="h-3 w-3" /> teste usado em {dt(t.used_at)}
                          </div>
                        ))}
                      </>
                    )}
                </Section>
              </TabsContent>

              <TabsContent value="licencas" className="mt-4 space-y-4">
                {userId && <LicensePinReveal userId={userId} />}

                <Section title="Licenças" count={data.licenses.length}>
                  {data.licenses.length === 0
                    ? empty
                    : data.licenses.map((l: any) => {
                        const active = isActive(l);
                        const days = l.expires_at
                          ? Math.floor((new Date(l.expires_at).getTime() - Date.now()) / 86400000)
                          : null;
                        return (
                          <div key={l.id} className="rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <CopyLine value={l.yaarsa_email} label="Login do painel" />
                              <Badge variant={active ? "default" : "secondary"} className="shrink-0 text-[10px]">
                                {active ? "ativa" : l.suspended_at ? "pausada" : l.revoked ? "revogada" : "expirada"}
                              </Badge>
                            </div>
                            <div className="mt-0.5 text-[11px] text-muted-foreground">
                              {l.plan_slug} · {l.panel} · vence {d(l.expires_at)}
                              {active && days !== null ? ` (${days}d)` : ""}
                              {l.is_trial ? " · trial" : ""}
                            </div>
                            {l.password_sync_status && (
                              <div className="mt-0.5 text-[10px] text-muted-foreground">
                                senha: {l.password_sync_status}
                                {l.password_synced_at ? ` em ${d(l.password_synced_at)}` : ""}
                              </div>
                            )}
                            <LicenseActions license={l} userId={userId} onDone={async () => { if (userId) await fetchData(userId); }} />
                            {!l.is_trial && (
                              <div className="mt-2 border-t border-border/40 pt-2">
                                <LicensePauseControls staff license={l} onDone={() => { if (userId) void fetchData(userId); }} />
                              </div>
                            )}
                            <LicenseHistory licenseId={l.id} />
                          </div>

                        );
                      })}
                </Section>

                <Section title="Play Protect" count={data.playProtect?.length ?? data.apkJobs.length}>
                  {(data.playProtect ?? []).length === 0 && data.apkJobs.length === 0
                    ? empty
                    : (
                      <>
                        {(data.playProtect ?? []).map((g: any) => (
                          <div key={g.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                            <span className="text-[11px] text-muted-foreground">{g.source ?? "acesso"}</span>
                            <span className="font-mono text-[11px]">até {d(g.expires_at)}</span>
                          </div>
                        ))}
                        {data.apkJobs.map((j: any) => (
                          <div key={j.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                            <span className="min-w-0 flex-1 truncate font-mono">{j.source_filename}</span>
                            <Badge variant="secondary" className="text-[10px]">{j.status}</Badge>
                          </div>
                        ))}
                      </>
                    )}
                </Section>

                <Section title="Códigos resgatados" count={data.redeemUses?.length ?? 0}>
                  {(data.redeemUses ?? []).length === 0
                    ? empty
                    : data.redeemUses.map((r: any) => (
                        <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                          <span className="flex items-center gap-1.5 font-mono"><Gift className="h-3 w-3" /> {r.code}</span>
                          <span className="text-[10px] text-muted-foreground">{d(r.created_at)}</span>
                        </div>
                      ))}
                </Section>
              </TabsContent>

              <TabsContent value="financeiro" className="mt-4 space-y-4">
                <Section title="Assinaturas" count={data.subscriptions?.length ?? 0}>
                  {(data.subscriptions ?? []).length === 0
                    ? empty
                    : data.subscriptions.map((sub: any) => (
                        <div key={sub.id} className="rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono">{sub.plan_slug}</span>
                            <Badge variant={sub.status === "active" ? "default" : "secondary"} className="text-[10px]">
                              {sub.status}
                            </Badge>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            renova {d(sub.current_period_end)}
                            {sub.cancel_at_period_end ? " · cancela no fim do período" : ""}
                            {sub.environment ? ` · ${sub.environment}` : ""}
                          </div>
                        </div>
                      ))}
                </Section>

                <Section title="Pedidos" count={data.orders.length}>
                  {data.orders.length === 0
                    ? empty
                    : data.orders.slice(0, 15).map((o: any) => (
                        <div key={o.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                          <div className="min-w-0">
                            <div className="truncate font-mono">{o.plan_slug}</div>
                            <div className="text-[11px] text-muted-foreground">{dt(o.created_at)}</div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-mono tabular-nums">{brl(o.amount)}</div>
                            <Badge variant={o.status === "paid" ? "default" : "secondary"} className="text-[10px]">
                              {o.status}
                            </Badge>
                          </div>
                        </div>
                      ))}
                </Section>

                <Section title="Vendas externas" count={(data.manualSales ?? []).length}>
                  <div className="rounded-lg border border-primary/25 bg-primary/5 p-2.5">
                    <div className="text-[11px] text-muted-foreground">
                      Registre venda feita por fora (Cakto/Gangstar). Soma no <b>Gasto total</b> — sem criar pedido.
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <Input
                        value={saleLabel}
                        onChange={(e) => setSaleLabel(e.target.value)}
                        placeholder="Plano (ex.: Gangstar Mensal)"
                        className="col-span-2 h-8 text-xs"
                      />
                      <Input
                        value={saleAmount}
                        onChange={(e) => setSaleAmount(e.target.value)}
                        inputMode="decimal"
                        placeholder="Valor (ex.: 4000)"
                        className="h-8 text-xs"
                      />
                      <Input
                        value={saleSource}
                        onChange={(e) => setSaleSource(e.target.value)}
                        placeholder="Origem (cakto, pix...)"
                        className="h-8 text-xs"
                      />
                    </div>
                    <Button size="sm" className="mt-2 h-8 w-full text-xs" disabled={savingSale} onClick={addManualSale}>
                      {savingSale ? <Loader2 className="h-3 w-3 animate-spin" /> : "Registrar venda"}
                    </Button>
                  </div>

                  {(data.manualSales ?? []).length === 0
                    ? null
                    : (data.manualSales as any[]).map((m) => (
                        <div key={m.id} className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                          <div className="min-w-0">
                            <div className="truncate">{m.label}</div>
                            <div className="text-[11px] text-muted-foreground">{dt(m.created_at)} · {m.source}</div>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-mono tabular-nums">{brl(m.amount)}</span>
                            <button
                              onClick={() => removeManualSale(m.id)}
                              className="rounded px-1.5 text-muted-foreground hover:text-destructive"
                              title="Remover venda"
                            >
                              ×
                            </button>
                          </div>
                        </div>
                      ))}
                </Section>

                <Section title="Reembolsos" count={data.refunds.length}>
                  {data.refunds.length === 0
                    ? empty
                    : data.refunds.map((r: any) => (
                        <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                          <span className="min-w-0 flex-1 truncate">{r.reason}</span>
                          <span className="font-mono tabular-nums">{brl(r.amount)}</span>
                          <Badge variant="secondary" className="text-[10px]">{r.status}</Badge>
                        </div>
                      ))}
                </Section>

                <Section title="Indicações" count={data.referrals.length}>
                  {data.referrals.length === 0
                    ? empty
                    : data.referrals.map((r: any) => (
                        <div key={r.id} className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-xs">
                          <span className="flex items-center gap-1.5"><KeySquare className="h-3 w-3" /> {d(r.created_at)}</span>
                          <span className="font-mono tabular-nums">{brl(r.reward_amount)}</span>
                          <Badge variant="secondary" className="text-[10px]">{r.reward_status}</Badge>
                        </div>
                      ))}
                </Section>
              </TabsContent>

              <TabsContent value="suporte" className="mt-4 space-y-4">
                <Section title="Tickets" count={data.threads.length}>
                  {data.threads.length === 0
                    ? empty
                    : data.threads.map((t: any) => (
                        <button
                          key={t.id}
                          onClick={() => onOpenThread?.(t.id)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg border border-border/60 bg-card/40 p-2 text-left text-xs hover:border-primary/50"
                        >
                          <span className="min-w-0 flex-1 truncate">
                            {t.subject}
                            <span className="block text-[10px] text-muted-foreground">
                              {t.category ?? "outro"} · {d(t.updated_at)}
                            </span>
                          </span>
                          {t.unread_by_staff > 0 && (
                            <span className="rounded-full bg-destructive px-1.5 text-[10px] text-destructive-foreground">
                              {t.unread_by_staff}
                            </span>
                          )}
                          <Badge variant="secondary" className="text-[10px]">{t.status}</Badge>
                        </button>
                      ))}
                </Section>

                <Section title="Fidelidade">
                  <div className="rounded-lg border border-border/60 bg-card/40 p-2 text-[11px] text-muted-foreground">
                    {s.loyaltyPoints} ponto(s) · tier {s.vipTier ?? "—"}
                    {data.loyalty?.days_active ? ` · ${data.loyalty.days_active} dia(s) ativo(s)` : ""}
                    {data.loyalty?.last_action_at ? ` · última ação ${d(data.loyalty.last_action_at)}` : ""}
                  </div>
                </Section>
              </TabsContent>
            <TabsContent value="comprovantes" className="mt-4">
                {userId && <CustomerReceipts userId={userId} />}
              </TabsContent>
            <TabsContent value="registro" className="mt-4">
                {userId && <CustomerPurchaseRecords userId={userId} />}
              </TabsContent>
            </Tabs>
          </div>
        ) : null}
        </ErrorBoundary>
      </SheetContent>
    </Sheet>
  );
}
