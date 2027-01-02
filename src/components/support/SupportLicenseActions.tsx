import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  KeyRound,
  RefreshCw,
  Loader2,
  AlertTriangle,
  Plus,
  Wrench,
  ChevronDown,
  Stethoscope,
  Upload,
  FileCheck2,
  X,
  CalendarClock,
  Server,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { toast } from "sonner";
import { supportErrorMessage } from "@/lib/support-error";
import { Button } from "@/components/ui/button";
import { ToolbarGroup, toolbarItem } from "@/components/support/chat-toolbar";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { adminReplaceUserTrial, adminCreateLicenseForClient, adminHealUserLogins, adminHealLicenseLogin } from "@/lib/admin.functions";
import { adminAttachReceiptForUser } from "@/lib/purchase-evidence.functions";
import { adminSetGangstarAccess, adminGetGangstarAccess } from "@/lib/gangstar.functions";
import { staffListRenewableLicenses, staffRenewClientServer, staffVerifyLicensePanel } from "@/lib/support-server-renewal.functions";
import { staffResumeLicense } from "@/lib/license.functions";
import { staffGetTrialPanel, staffSetTrialPanel, staffGetPanelMaintenance, staffSetPanelMaintenance } from "@/lib/support-trial-panel.functions";
import { useStepUpMfa } from "@/components/StepUpMfaDialog";
import { Gamepad2 } from "lucide-react";

/**
 * "Funções de mod" na conversa de suporte selecionada: um botão só, que abre um
 * menu com as ações de licença/acesso, pra não lotar o header.
 * NÃO provisiona nada por conta própria — só chama funções de admin já existentes
 * e testadas (adminReplaceUserTrial / adminCreateLicenseForClient /
 * adminHealUserLogins / adminAttachReceiptForUser).
 */

const PLANS = [
  { slug: "login-7d", label: "Semanal", hint: "7 dias" },
  { slug: "login-30d", label: "Mensal", hint: "30 dias" },
  { slug: "login-lifetime", label: "Vitalício", hint: "permanente" },
] as const;

const PLAN_LABELS: Record<string, string> = {
  "login-7d": "Semanal",
  "login-30d": "Mensal",
  "login-lifetime": "Vitalício",
  "server-monthly": "Servidor mensal",
  "server-monthly-legacy": "Servidor (cliente antigo)",
  "server-monthly-batroox": "Servidor BATROOX",
  "server-managed-monthly": "Gestão mensal",
};
function licenseLabel(l: { plan_slug?: string | null }): string {
  return (l.plan_slug && PLAN_LABELS[l.plan_slug]) || l.plan_slug || "Licença";
}

type TrialPanelKey = "auto" | "v455" | "v457" | "v46";
const TRIAL_PANEL_OPTIONS: { key: TrialPanelKey; label: string; hint: string }[] = [
  { key: "auto", label: "Automático", hint: "regra padrão (semanal)" },
  { key: "v455", label: "4.5.5", hint: "servidor semanal" },
  { key: "v457", label: "4.5.7", hint: "servidor mensal" },
  { key: "v46", label: "4.6 · Vitalício", hint: "servidor do vitalício" },
];
function trialPanelLabel(key: string): string {
  return TRIAL_PANEL_OPTIONS.find((o) => o.key === key)?.label ?? key;
}

const MAX_RECEIPT_BYTES = 5 * 1024 * 1024;

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result ?? "");
      const comma = s.indexOf(",");
      resolve(comma >= 0 ? s.slice(comma + 1) : s);
    };
    reader.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    reader.readAsDataURL(file);
  });
}

export function SupportLicenseActions({
  userId,
  email,
  threadId,
  onDone,
}: {
  userId: string;
  email?: string | null;
  threadId: string;
  onDone?: () => void;
}) {
  const replaceTrial = useServerFn(adminReplaceUserTrial);
  const createLicense = useServerFn(adminCreateLicenseForClient);
  const healLogins = useServerFn(adminHealUserLogins);
  const attachReceipt = useServerFn(adminAttachReceiptForUser);
  const setGangstar = useServerFn(adminSetGangstarAccess);
  const getGangstar = useServerFn(adminGetGangstarAccess);
  const listRenewable = useServerFn(staffListRenewableLicenses);
  const renewServer = useServerFn(staffRenewClientServer);
  const verifyPanel = useServerFn(staffVerifyLicensePanel);
  const resumeLicense = useServerFn(staffResumeLicense);
  const healLicense = useServerFn(adminHealLicenseLogin);
  const getTrialPanel = useServerFn(staffGetTrialPanel);
  const setTrialPanel = useServerFn(staffSetTrialPanel);
  const getMaintenance = useServerFn(staffGetPanelMaintenance);
  const setMaintenance = useServerFn(staffSetPanelMaintenance);

  const { runWithStepUp, dialog: stepUpDialog } = useStepUpMfa();

  const [renewOpen, setRenewOpen] = useState(false);
  const [renewLoading, setRenewLoading] = useState(false);
  const [renewList, setRenewList] = useState<any[]>([]);
  const [renewBusyId, setRenewBusyId] = useState<string | null>(null);
  const [resumeBusyId, setResumeBusyId] = useState<string | null>(null);
  const [verifyBusyId, setVerifyBusyId] = useState<string | null>(null);
  const [healBusyId, setHealBusyId] = useState<string | null>(null);
  // Resultado da verificação no painel, por licença (id -> { verdict, message }).
  const [verifications, setVerifications] = useState<Record<string, { verdict: string; message: string }>>({});

  const [trialSrvOpen, setTrialSrvOpen] = useState(false);
  const [trialSrvLoading, setTrialSrvLoading] = useState(false);
  const [trialSrv, setTrialSrv] = useState<{ choice: string; effective: string; available: Record<string, boolean>; maintenance: Record<string, boolean> } | null>(null);
  const [trialSrvBusy, setTrialSrvBusy] = useState<string | null>(null);
  const [maintBusy, setMaintBusy] = useState<string | null>(null);

  const [gangstar, setGangstarState] = useState<boolean | null>(null);
  const [gangstarBusy, setGangstarBusy] = useState(false);

  const [trialOpen, setTrialOpen] = useState(false);
  const [trialBusy, setTrialBusy] = useState(false);
  const [healBusy, setHealBusy] = useState(false);
  const [licOpen, setLicOpen] = useState(false);
  const [plan, setPlan] = useState<string>("login-30d");
  // Servidor onde a licença nova será criada. "auto" = deixa o plano decidir.
  const [createPanel, setCreatePanel] = useState<string>("auto");
  // Servidores em manutenção (informativo p/ equipe), carregado ao abrir diálogos.
  const [maint, setMaint] = useState<Record<string, boolean>>({});
  const [file, setFile] = useState<File | null>(null);
  const [courtesy, setCourtesy] = useState(false);
  // Ficha do cliente: quanto pagou (entra no Gasto total).
  const [amount, setAmount] = useState<string>("");
  // Ficha extra (vai pro registro da venda): forma de pagamento, origem e contato.
  const [payMethod, setPayMethod] = useState<string>("pix");
  const [saleOrigin, setSaleOrigin] = useState<string>("");
  const [contact, setContact] = useState<string>("");
  const [licBusy, setLicBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const resetLicense = () => {
    setFile(null);
    setCourtesy(false);
    setAmount("");
    setPayMethod("pix");
    setSaleOrigin("");
    setContact("");
    setPlan("login-30d");
    setCreatePanel("auto");
    if (fileRef.current) fileRef.current.value = "";
  };

  // Aceita "150", "150.50" e "150,50" (vírgula pt-BR).
  const parsedAmount = Number((amount || "").trim().replace(",", "."));
  const amountValid = courtesy || (Number.isFinite(parsedAmount) && parsedAmount > 0);
  const planLabel = PLANS.find((p) => p.slug === plan)?.label ?? plan;

  const doRecreateTrial = async () => {
    setTrialBusy(true);
    try {
      await runWithStepUp(() => replaceTrial({ data: { userId, postToThreadId: threadId } }));
      toast.success("Trial recriada — o cliente vê as novas credenciais no painel dele.");
      setTrialOpen(false);
      onDone?.();
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível recriar a trial."));
    } finally {
      setTrialBusy(false);
    }
  };

  useEffect(() => {
    let active = true;
    setGangstarState(null);
    getGangstar({ data: { userId } })
      .then((r: any) => { if (active) setGangstarState(!!r?.hasAccess); })
      .catch(() => { if (active) setGangstarState(false); });
    return () => { active = false; };
  }, [getGangstar, userId]);

  const doToggleGangstar = async () => {
    const next = !gangstar;
    setGangstarBusy(true);
    try {
      await setGangstar({ data: { userId, enabled: next } });
      setGangstarState(next);
      toast.success(next ? "Acesso ao painel Gangstar liberado." : "Acesso ao painel Gangstar removido.");
      onDone?.();
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível alterar o acesso Gangstar."));
    } finally {
      setGangstarBusy(false);
    }
  };

  const openRenew = () => {
    setRenewOpen(true);
    setRenewLoading(true);
    setRenewList([]);
    listRenewable({ data: { userId } })
      .then((r: any) => setRenewList(r?.licenses ?? []))
      .catch((e: any) => toast.error(supportErrorMessage(e, "Não foi possível carregar as licenças.")))
      .finally(() => setRenewLoading(false));
  };

  const doRenewServer = async (licenseId: string) => {
    setRenewBusyId(licenseId);
    try {
      const r: any = await runWithStepUp(() =>
        renewServer({ data: { userId, licenseId, postToThreadId: threadId } }),
      );
      toast.success(r?.message ?? "Mensalidade do servidor renovada.");
      // Recarrega do servidor pra mostrar o estado REAL. A atualização otimista
      // antiga gravava r.expires_at (expiração da licença) no campo
      // server_paid_until (mensalidade) — campos diferentes — e por isso a
      // tela continuava com a data velha depois de renovar.
      try {
        const fresh: any = await listRenewable({ data: { userId } });
        setRenewList(fresh?.licenses ?? []);
      } catch {
        /* se a recarga falhar, mantém a lista atual */
      }
      onDone?.();
      // Verificação automática: confirma no painel que a renovação pegou.
      await runVerify(licenseId);
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível renovar o servidor."));
    } finally {
      setRenewBusyId(null);
    }
  };

  // Relê o painel e guarda o resultado da verificação para a licença.
  const runVerify = async (licenseId: string) => {
    setVerifyBusyId(licenseId);
    try {
      const v: any = await verifyPanel({ data: { userId, licenseId } });
      setVerifications((prev) => ({ ...prev, [licenseId]: { verdict: v.verdict, message: v.message } }));
    } catch (e: any) {
      setVerifications((prev) => ({
        ...prev,
        [licenseId]: { verdict: "unreadable", message: supportErrorMessage(e, "Não foi possível verificar no painel.") },
      }));
    } finally {
      setVerifyBusyId(null);
    }
  };

  // Reativa (despausa) o login usando o fluxo canônico testado (resumeLicenseCore):
  // recria a conta com a senha original e descongela os dias. É o jeito certo de
  // restaurar um cliente pausado — "Renovar servidor" não despausa de propósito.
  const doResume = async (licenseId: string) => {
    setResumeBusyId(licenseId);
    try {
      const r: any = await runWithStepUp(() => resumeLicense({ data: { licenseId } }));
      toast.success(r?.message ?? "Login reativado com sucesso.");
      try {
        const fresh: any = await listRenewable({ data: { userId } });
        setRenewList(fresh?.licenses ?? []);
      } catch {
        /* mantém a lista atual */
      }
      onDone?.();
      await runVerify(licenseId);
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível reativar o login."));
    } finally {
      setResumeBusyId(null);
    }
  };

  // Recria o login no painel quando a conta sumiu (mesma lógica do "Reparar
  // acesso", por licença): healLicenseLogin recria com as credenciais salvas e
  // a validade correta. Só faz sentido quando a licença NÃO está pausada.
  const doRecreateLogin = async (licenseId: string) => {
    setHealBusyId(licenseId);
    try {
      const r: any = await runWithStepUp(() => healLicense({ data: { licenseId, forceRecreate: true } }));
      toast.success(r?.message ?? "Login recriado no painel.", { duration: 9000 });
      try {
        const fresh: any = await listRenewable({ data: { userId } });
        setRenewList(fresh?.licenses ?? []);
      } catch {
        /* mantém a lista atual */
      }
      onDone?.();
      await runVerify(licenseId);
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível recriar o login."));
    } finally {
      setHealBusyId(null);
    }
  };

  const openTrialServer = () => {
    setTrialSrvOpen(true);
    setTrialSrvLoading(true);
    setTrialSrv(null);
    getTrialPanel()
      .then((r: any) => { setTrialSrv(r); if (r?.maintenance) setMaint(r.maintenance); })
      .catch((e: any) => toast.error(supportErrorMessage(e, "Não foi possível carregar o servidor dos trials.")))
      .finally(() => setTrialSrvLoading(false));
  };

  const toggleMaintenance = async (panel: string, on: boolean) => {
    setMaintBusy(panel);
    try {
      const r: any = await setMaintenance({ data: { panel, maintenance: on } });
      if (r?.maintenance) {
        setMaint(r.maintenance);
        setTrialSrv((t) => (t ? { ...t, maintenance: r.maintenance } : t));
      }
      toast.success(on ? "Servidor marcado como em manutenção." : "Servidor marcado como ativo.");
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível mudar o status do servidor."));
    } finally {
      setMaintBusy(null);
    }
  };

  const chooseTrialServer = async (panel: string) => {
    setTrialSrvBusy(panel);
    try {
      const r: any = await runWithStepUp(() => setTrialPanel({ data: { panel } }));
      if (r?.ok) {
        toast.success(
          panel === "auto"
            ? "Os próximos trials voltam a usar a escolha automática."
            : `Os próximos trials passam a ser criados no ${trialPanelLabel(r.effective)}.`,
        );
        setTrialSrv((t) => (t ? { ...t, choice: panel, effective: r.effective } : t));
      } else {
        toast.error(r?.message ?? "Não foi possível salvar a escolha.");
      }
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Falha ao salvar a escolha."));
    } finally {
      setTrialSrvBusy(null);
    }
  };

  const doHeal = async () => {
    setHealBusy(true);
    try {
      const res: any = await healLogins({ data: { userId } });
      const healed = res?.healed ?? [];
      const failed = healed.filter((h: any) => h.action === "failed");
      if (healed.length === 0) {
        toast.info("Nenhuma licença ativa para reparar neste cliente.");
      } else if (failed.length === healed.length) {
        toast.error("Não foi possível reparar o acesso. Tente de novo em instantes.");
      } else {
        toast.success("Acesso reparado — senha reaplicada no painel.");
      }
      onDone?.();
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Falha ao reparar o acesso."));
    } finally {
      setHealBusy(false);
    }
  };

  const onPickFile = (f: File | null) => {
    if (f && f.size > MAX_RECEIPT_BYTES) {
      toast.error("Arquivo acima de 5 MB. Envie um menor.");
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    setFile(f);
    if (f) setCourtesy(false);
  };

  const canEmit = (!!file || courtesy) && !licBusy && amountValid;

  const doAddLicense = async () => {
    if (!email) {
      toast.error("Cliente sem e-mail no cadastro — não dá para emitir por aqui.");
      return;
    }
    if (!file && !courtesy) return;
    if (!amountValid) {
      toast.error("Preencha a ficha: informe o valor pago (ou marque cortesia).");
      return;
    }
    setLicBusy(true);
    try {
      // 1) Anexa o comprovante primeiro (se houver). Assim não dá pra esquecer.
      if (file) {
        const base64 = await fileToBase64(file);
        await attachReceipt({ data: { userId, filename: file.name, base64, payerName: email ?? undefined } });
      }
      // 2) Emite a licença e posta as credenciais na conversa.
      await runWithStepUp(() => createLicense({
        data: {
          userEmail: email,
          planSlug: plan as any,
          postToThreadId: threadId,
          amountPaid: courtesy ? 0 : parsedAmount,
          courtesy,
          purchaseLabel: planLabel,
          ...(payMethod ? { paymentMethod: payMethod as any } : {}),
          ...(saleOrigin ? { saleOrigin: saleOrigin as any } : {}),
          ...(contact.trim() ? { customerContact: contact.trim() } : {}),
          ...(createPanel !== "auto" ? { panel: createPanel as any } : {}),
        },
      }));
      toast.success(
        file ? "Comprovante anexado e licença emitida na conversa." : "Licença emitida — credenciais enviadas na conversa.",
      );
      setLicOpen(false);
      resetLicense();
      onDone?.();
    } catch (e: any) {
      toast.error(supportErrorMessage(e, "Não foi possível emitir a licença."));
    } finally {
      setLicBusy(false);
    }
  };

  return (
    <>
      {stepUpDialog}
      <ToolbarGroup label="Funções de mod">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost" className={toolbarItem} title="Ações de licença e acesso" disabled={healBusy}>
              {healBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Wrench className="h-3 w-3" />}
              Funções de mod
              <ChevronDown className="h-3 w-3 opacity-70" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuLabel>Licença e acesso</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onSelect={() => {
                // deixa o menu fechar antes de abrir o diálogo (evita o
                // diálogo fechar na hora por corrida de foco do Radix)
                setTimeout(() => setLicOpen(true), 0);
                getMaintenance().then((r: any) => { if (r?.maintenance) setMaint(r.maintenance); }).catch(() => {});
              }}
            >
              <Plus className="mr-2 h-4 w-4" /> Adicionar licença
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void doHeal()}>
              <Stethoscope className="mr-2 h-4 w-4" /> Reparar acesso
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setTimeout(() => openRenew(), 0); }}>
              <CalendarClock className="mr-2 h-4 w-4" /> Renovar servidor (dia 20)
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => { setTimeout(() => openTrialServer(), 0); }}>
              <Server className="mr-2 h-4 w-4" /> Servidor dos trials
            </DropdownMenuItem>
            <DropdownMenuItem disabled={gangstar === null || gangstarBusy} onSelect={() => void doToggleGangstar()}>
              <Gamepad2 className="mr-2 h-4 w-4" />
              {gangstar === null ? "Acesso Gangstar…" : gangstar ? "Remover acesso Gangstar" : "Liberar acesso Gangstar"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="text-amber-500 focus:text-amber-500"
              onSelect={() => {
                setTimeout(() => setTrialOpen(true), 0);
              }}
            >
              <RefreshCw className="mr-2 h-4 w-4" /> Recriar trial
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ToolbarGroup>

      {/* Recriar trial — confirmação, porque apaga a conta de teste antiga no painel */}
      <AlertDialog open={trialOpen} onOpenChange={setTrialOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Recriar a trial deste cliente?</AlertDialogTitle>
            <AlertDialogDescription>
              Remove a conta de teste atual no painel e gera uma nova trial, com credenciais novas, para{" "}
              <strong>{email ?? "este cliente"}</strong>. Use quando a trial travou, expirou ou deu erro de login.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={trialBusy}>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              disabled={trialBusy}
              onClick={(e) => {
                e.preventDefault();
                void doRecreateTrial();
              }}
            >
              {trialBusy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Recriar trial
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Servidor dos próximos trials — configuração GLOBAL (vale pra todos) */}
      <Dialog open={trialSrvOpen} onOpenChange={(o) => { if (trialSrvBusy === null) setTrialSrvOpen(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Servidor dos testes grátis</DialogTitle>
            <DialogDescription>
              Escolhe em qual VPS os <strong>próximos</strong> trials serão criados. Vale na hora, sem deploy, e é{" "}
              <strong>global</strong> (todos os trials, não só deste cliente). Os trials já criados ficam onde estão.
            </DialogDescription>
          </DialogHeader>

          {trialSrvLoading || !trialSrv ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                Criando agora em: <strong className="text-foreground">{trialPanelLabel(trialSrv.effective)}</strong>
                {trialSrv.choice !== "auto" && trialSrv.available?.[trialSrv.choice] === false && (
                  <span className="ml-1 text-amber-500">(escolhido indisponível — caindo no efetivo)</span>
                )}
              </p>
              <div className="grid gap-2">
                {TRIAL_PANEL_OPTIONS.map((opt) => {
                  const active = (trialSrv.choice ?? "auto") === opt.key;
                  const unavailable = opt.key !== "auto" && trialSrv.available?.[opt.key] === false;
                  const inMaint = opt.key !== "auto" && !!trialSrv.maintenance?.[opt.key];
                  return (
                    <div
                      key={opt.key}
                      className={cn(
                        "flex items-center gap-2 rounded-lg border p-2 pl-3 text-sm transition-colors",
                        active ? "border-primary bg-primary/5" : "border-border",
                      )}
                    >
                      <button
                        type="button"
                        disabled={unavailable || trialSrvBusy !== null}
                        onClick={() => void chooseTrialServer(opt.key)}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left disabled:opacity-50"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-foreground">
                            {opt.label}
                            {active && <span className="ml-2 text-xs text-primary">• em uso</span>}
                            {unavailable && <span className="ml-2 text-xs text-muted-foreground">• sem servidor</span>}
                            {inMaint && (
                              <span className="ml-2 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                                em manutenção
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-muted-foreground">{opt.hint}</p>
                        </div>
                        {trialSrvBusy === opt.key && <Loader2 className="h-4 w-4 animate-spin" />}
                      </button>
                      {opt.key !== "auto" && (
                        <button
                          type="button"
                          disabled={maintBusy !== null}
                          onClick={() => void toggleMaintenance(opt.key, !inMaint)}
                          className={cn(
                            "shrink-0 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors disabled:opacity-50",
                            inMaint
                              ? "border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-400"
                              : "border-border text-muted-foreground hover:text-foreground",
                          )}
                          title={inMaint ? "Marcar como ativo" : "Marcar em manutenção"}
                        >
                          {maintBusy === opt.key ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : inMaint ? (
                            "Ativar"
                          ) : (
                            "Manutenção"
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                "Manutenção" é só um aviso pra equipe (cliente não vê): serve pra ninguém achar que o servidor caído é bug do site.
              </p>
            </>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setTrialSrvOpen(false)} disabled={trialSrvBusy !== null}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Renovar mensalidade do servidor — lista as licenças do cliente e renova até o dia 20 */}
      <Dialog open={renewOpen} onOpenChange={(o) => { if (renewBusyId === null) setRenewOpen(o); }}>
        <DialogContent className="max-w-md max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Renovar mensalidade do servidor</DialogTitle>
            <DialogDescription>
              <strong>Renovar servidor</strong> adianta a mensalidade de{" "}
              <strong>{email ?? "este cliente"}</strong> até o próximo dia 20 (use quando o cliente já
              pagou o servidor). Se a licença estiver <strong>pausada</strong>, use <strong>Reativar
              login</strong> — renovar o servidor não despausa. Depois de cada ação, o sistema verifica
              no painel se o acesso está mesmo valendo.
            </DialogDescription>
          </DialogHeader>

          {renewLoading ? (
            <div className="flex items-center justify-center py-8 text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : renewList.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Este cliente não tem licença de servidor para renovar.
            </p>
          ) : (
            <div className="grid gap-2">
              {renewList.map((l) => {
                const v = verifications[l.id];
                const anyBusy =
                  renewBusyId !== null || resumeBusyId !== null || verifyBusyId !== null || healBusyId !== null;
                // Conta não confirmada no painel (sumiu ou leitura falhou) e a
                // licença NÃO está pausada -> oferece recriar como opção manual.
                const canRecreate = (v?.verdict === "not_found" || v?.verdict === "unreadable") && !l.suspended;
                return (
                  <div key={l.id} className="rounded-lg border border-border p-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-foreground">{licenseLabel(l)}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {l.yaarsa_email || "sem login"}
                        {l.server_paid_until
                          ? ` · servidor até ${new Date(l.server_paid_until).toLocaleDateString("pt-BR")}`
                          : " · sem data de servidor"}
                        {l.revoked ? " · revogada" : ""}
                        {l.suspended ? " · pausada" : ""}
                      </p>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {l.suspended && (
                        <Button size="sm" onClick={() => void doResume(l.id)} disabled={anyBusy}>
                          {resumeBusyId === l.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <RotateCcw className="mr-1 h-4 w-4" />}
                          Reativar login
                        </Button>
                      )}
                      <Button size="sm" variant={l.suspended ? "outline" : "default"} onClick={() => void doRenewServer(l.id)} disabled={anyBusy}>
                        {renewBusyId === l.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CalendarClock className="mr-1 h-4 w-4" />}
                        Renovar servidor
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void runVerify(l.id)} disabled={anyBusy}>
                        {verifyBusyId === l.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <ShieldCheck className="mr-1 h-4 w-4" />}
                        Verificar
                      </Button>
                    </div>
                    {v && (
                      <div className="mt-2">
                        <p
                          className={`text-xs ${
                            v.verdict === "active"
                              ? "text-emerald-500"
                              : v.verdict === "unreadable"
                                ? "text-muted-foreground"
                                : "text-amber-500"
                          }`}
                        >
                          {v.verdict === "active" ? "✓ " : "⚠ "}
                          {v.message}
                        </p>
                        {canRecreate && (
                          <Button size="sm" variant="secondary" className="mt-2" onClick={() => void doRecreateLogin(l.id)} disabled={anyBusy}>
                            {healBusyId === l.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Wrench className="mr-1 h-4 w-4" />}
                            Recriar login
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setRenewOpen(false)} disabled={renewBusyId !== null}>
              Fechar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Adicionar licença — com anexo do comprovante na hora */}
      <Dialog
        open={licOpen}
        onOpenChange={(o) => {
          setLicOpen(o);
          if (!o) resetLicense();
        }}
      >
        <DialogContent className="max-w-md max-h-[88vh] gap-3 p-5 overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Adicionar licença</DialogTitle>
            <DialogDescription>
              Emite uma licença paga para <strong>{email ?? "este cliente"}</strong> e envia as credenciais aqui
              na conversa.
            </DialogDescription>
          </DialogHeader>

          {/* Comprovante — anexo na hora, pra não esquecer */}
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="flex items-center gap-2 text-sm font-semibold text-amber-500">
              <AlertTriangle className="h-4 w-4" /> O cliente acabou de pagar?
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Anexe o comprovante agora — fica salvo na aba <strong>Comprovantes</strong>, vinculado a este cliente.
            </p>

            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,application/pdf"
              className="hidden"
              onChange={(e) => onPickFile(e.target.files?.[0] ?? null)}
            />

            {file ? (
              <div className="mt-2.5 flex items-center gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-2 text-xs">
                <FileCheck2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span className="min-w-0 flex-1 truncate text-foreground">{file.name}</span>
                <button
                  type="button"
                  onClick={() => onPickFile(null)}
                  className="shrink-0 rounded p-0.5 text-muted-foreground hover:text-foreground"
                  aria-label="Remover comprovante"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2.5 w-full border-amber-500/40 text-amber-500 hover:bg-amber-500/10 hover:text-amber-400"
                onClick={() => fileRef.current?.click()}
                disabled={courtesy}
              >
                <Upload className="h-4 w-4" /> Anexar comprovante (PNG, JPG ou PDF)
              </Button>
            )}

            <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={courtesy}
                onCheckedChange={(v) => {
                  const on = !!v;
                  setCourtesy(on);
                  if (on) onPickFile(null);
                }}
              />
              <span>É liberação sem pagamento (cortesia / sem comprovante).</span>
            </label>
          </div>

          {/* Ficha do cliente: valor pago → entra no Gasto total */}
          <div className="rounded-lg border border-border bg-muted/30 p-3">
            <div className="flex items-center justify-between gap-2">
              <Label className="text-xs font-semibold text-foreground">Valor pago (R$)</Label>
              <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">Ficha do cliente</span>
            </div>
            <Input
              type="text"
              inputMode="decimal"
              value={courtesy ? "" : amount}
              disabled={courtesy}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))}
              placeholder={courtesy ? "Cortesia (R$ 0)" : "ex.: 29,90"}
              className="mt-2 font-mono"
            />
            <p className="mt-1.5 text-[11px] text-muted-foreground">
              {courtesy
                ? "Cortesia: não soma no total gasto."
                : <>Registra <strong className="text-foreground">{planLabel}</strong> e soma no <strong className="text-foreground">Gasto total</strong> do cliente.</>}
            </p>
          </div>

          {/* Ficha extra: forma de pagamento, origem e contato (vão pro registro da venda) */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label className="text-xs text-muted-foreground">Forma de pagamento</Label>
              <select
                value={payMethod}
                onChange={(e) => setPayMethod(e.target.value)}
                className="mt-1 w-full rounded-md border border-border bg-background px-2 py-2 text-sm"
              >
                <option value="pix">Pix</option>
                <option value="cartao">Cartão</option>
                <option value="dinheiro">Dinheiro</option>
                <option value="outro">Outro</option>
              </select>
            </div>
            <div>
              <Label className="text-xs text-muted-foreground">Origem da venda</Label>
              <select
                value={saleOrigin}
                onChange={(e) => setSaleOrigin(e.target.value)}
                className="mt-1 w-full rounded-md border border-border bg-background px-2 py-2 text-sm"
              >
                <option value="">— selecionar —</option>
                <option value="site">Site</option>
                <option value="whatsapp">WhatsApp</option>
                <option value="indicacao">Indicação</option>
                <option value="grupo">Grupo</option>
                <option value="outro">Outro</option>
              </select>
            </div>
          </div>
          <div>
            <Label className="text-xs text-muted-foreground">Contato do cliente (opcional)</Label>
            <Input
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value.slice(0, 60))}
              placeholder="WhatsApp/telefone — ex.: (11) 99999-9999"
              className="mt-1"
            />
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">Plano</Label>
            <RadioGroup value={plan} onValueChange={setPlan} className="mt-2 grid grid-cols-3 gap-2">
              {PLANS.map((p) => (
                <label
                  key={p.slug}
                  className={cn(
                    "flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl border px-2 py-3 text-center transition-all",
                    plan === p.slug
                      ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                      : "border-border hover:border-primary/40 hover:bg-muted/40",
                  )}
                >
                  <RadioGroupItem value={p.slug} className="sr-only" />
                  <span className="text-sm font-semibold text-foreground">{p.label}</span>
                  <span className="text-[11px] text-muted-foreground">{p.hint}</span>
                </label>
              ))}
            </RadioGroup>
          </div>

          <div>
            <Label className="text-xs text-muted-foreground">Servidor</Label>
            <RadioGroup value={createPanel} onValueChange={setCreatePanel} className="mt-2 grid grid-cols-2 gap-2">
              {TRIAL_PANEL_OPTIONS.map((opt) => (
                <label
                  key={opt.key}
                  className={cn(
                    "flex cursor-pointer flex-col gap-0.5 rounded-xl border px-3 py-2.5 transition-all",
                    createPanel === opt.key
                      ? "border-primary bg-primary/10 ring-1 ring-primary/40"
                      : "border-border hover:border-primary/40 hover:bg-muted/40",
                  )}
                >
                  <RadioGroupItem value={opt.key} className="sr-only" />
                  <span className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold text-foreground">{opt.label}</span>
                    {opt.key !== "auto" && maint[opt.key] && (
                      <span className="rounded bg-amber-500/15 px-1 py-0.5 text-[9px] font-semibold uppercase leading-none text-amber-600 dark:text-amber-400">
                        manut.
                      </span>
                    )}
                  </span>
                  <span className="text-[11px] text-muted-foreground">{opt.hint}</span>
                </label>
              ))}
            </RadioGroup>
            <p className="mt-2 text-[11px] text-muted-foreground">
              Onde criar o login. Ex.: emitir um 7 dias no servidor que está online.
            </p>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setLicOpen(false)} disabled={licBusy}>
              Cancelar
            </Button>
            <Button onClick={() => void doAddLicense()} disabled={!canEmit}>
              {licBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              Emitir licença
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
