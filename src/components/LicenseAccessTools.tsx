import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ArrowLeftRight, Check, KeyRound, LifeBuoy, Loader2, RadioTower, RefreshCw, Server, ShieldAlert, Wrench, X } from "lucide-react";
import { toast } from "sonner";
import { isPasswordValid, passwordError, passwordRules } from "@/lib/password-policy";
import { friendlyPanelError } from "@/lib/panel-errors";
import { canReset2fa, TWOFA_RESET_COOLDOWN_DAYS } from "@/lib/twofa-reset-rules";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  changeMyLicensePassword,
  repairMyLicenseAccess,
  reset2faMyLicenseAccess,
  resyncMyServerRenewal,
  syncMyLicensesWithPanel,
  listMyServerOptions,
  changeMyLicenseServer,
} from "@/lib/license.functions";


/**
 * Ações de autoatendimento da licença: trocar a senha do painel BTmob,
 * ressincronizar o acesso quando o login não funciona e reprocessar a
 * renovação do servidor já paga.
 */
export function LicenseAccessTools({
  licenseId,
  paused,
  last2faResetAt,
  onDone,
}: {
  licenseId: string;
  paused?: boolean;
  last2faResetAt?: string | null;
  onDone?: () => void;
}) {
  const changePassword = useServerFn(changeMyLicensePassword);
  const repairAccess = useServerFn(repairMyLicenseAccess);
  const reset2fa = useServerFn(reset2faMyLicenseAccess);
  const resyncRenewal = useServerFn(resyncMyServerRenewal);
  const syncPanel = useServerFn(syncMyLicensesWithPanel);
  const listServers = useServerFn(listMyServerOptions);
  const changeServer = useServerFn(changeMyLicenseServer);

  const [srvOpen, setSrvOpen] = useState(false);
  const [srvLoading, setSrvLoading] = useState(false);
  const [srvOptions, setSrvOptions] = useState<Array<{ key: string; label: string; available: boolean; current: boolean }>>([]);
  const [srvBusy, setSrvBusy] = useState<string | null>(null);

  const openServers = () => {
    setSrvOpen(true);
    setSrvLoading(true);
    setSrvOptions([]);
    listServers({ data: { licenseId } })
      .then((r: any) => setSrvOptions(r?.options ?? []))
      .catch((e: any) => toast.error(e?.message ?? "Não foi possível carregar os servidores."))
      .finally(() => setSrvLoading(false));
  };

  const chooseServer = async (targetPanel: string) => {
    setSrvBusy(targetPanel);
    const t = toast.loading("Trocando de servidor…");
    try {
      const res: any = await changeServer({ data: { licenseId, targetPanel } });
      toast.success(res?.message ?? "Servidor trocado.", { id: t, duration: 9000 });
      setSrvOpen(false);
      onDone?.();
    } catch (e: any) {
      toast.error(friendlyPanelError(e?.message) ?? e?.message ?? "Não foi possível trocar de servidor.", { id: t });
    } finally {
      setSrvBusy(null);
    }
  };

  const [open, setOpen] = useState(false);
  const [pwd, setPwd] = useState("");
  const [pwd2, setPwd2] = useState("");
  const [saving, setSaving] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [resyncing, setResyncing] = useState(false);
  const [panelSyncing, setPanelSyncing] = useState(false);

  // "Perdeu seu 2FA?" — recria o acesso (destrutivo, trava 30 dias).
  const [twoFaOpen, setTwoFaOpen] = useState(false);
  const [twoFaConsent, setTwoFaConsent] = useState(false);
  const [twoFaRunning, setTwoFaRunning] = useState(false);
  const [twoFaResetAt, setTwoFaResetAt] = useState<string | null>(last2faResetAt ?? null);
  const [twoFaCreds, setTwoFaCreds] = useState<{ username: string; email: string; password: string } | null>(null);
  const twoFaGate = canReset2fa(twoFaResetAt);

  const runReset2fa = async () => {
    if (twoFaRunning || !twoFaConsent) return;
    setTwoFaRunning(true);
    const t = toast.loading("Recriando seu acesso no painel… isso pode levar alguns segundos.");
    try {
      const res: any = await Promise.race([
        reset2fa({ data: { licenseId, confirm: true } }),
        new Promise((_, rej) => setTimeout(() => rej(new Error("O painel demorou a responder. Espere 1 minuto e confira seu login antes de tentar de novo.")), 35000)),
      ]);
      setTwoFaCreds(res?.credentials ?? null);
      setTwoFaResetAt(new Date().toISOString());
      setTwoFaConsent(false);
      toast.success(res?.message ?? "Acesso recriado.", { id: t, duration: 9000 });
      onDone?.();
    } catch (e: any) {
      toast.error(friendlyPanelError(e, "Não foi possível recriar o acesso agora."), { id: t, duration: 9000 });
    } finally {
      setTwoFaRunning(false);
    }
  };


  const rules = passwordRules(pwd);
  const pwdOk = isPasswordValid(pwd);

  const submitPassword = async () => {
    if (!pwdOk) {
      toast.error(passwordError(pwd) ?? "Senha fora da política.");
      return;
    }
    if (pwd !== pwd2) {
      toast.error("As senhas não são iguais.");
      return;
    }
    setSaving(true);
    const t = toast.loading("Aplicando a nova senha no painel… isso pode levar alguns segundos.");
    try {
      const res: any = await changePassword({ data: { licenseId, newPassword: pwd.trim() } });
      toast.success(res?.message ?? "Senha atualizada.", { id: t });
      setOpen(false);
      setPwd("");
      setPwd2("");
      onDone?.();
    } catch (e: any) {
      toast.error(e?.message ?? "Não foi possível trocar a senha agora.", { id: t });
    } finally {
      setSaving(false);
    }
  };


  const runRepair = async () => {
    if (repairing) return;
    setRepairing(true);
    const t = toast.loading("Reparando seu acesso no painel… pode levar até 30 segundos.");
    try {
      const res: any = await Promise.race([
        repairAccess({ data: { licenseId } }),
        new Promise((_, rej) =>
          setTimeout(() => rej(new Error("O painel não respondeu a tempo. Espere 1 minuto, teste o login e tente de novo se precisar.")), 35000),
        ),
      ]);
      const steps: string[] = Array.isArray(res?.steps) ? res.steps : [];
       const notify = res?.warning ? toast.warning : toast.success;
       notify(res?.message ?? "Acesso ressincronizado.", {
        id: t,
         description: res?.warning ?? (steps.length ? steps.slice(-3).join(" • ") : undefined),
        duration: 8000,
      });
      onDone?.();
    } catch (e: any) {
      const msg = friendlyPanelError(e, "Falha ao reparar o acesso.");
      const busy = /andamento/i.test(msg);
      toast.error(busy ? "Já estamos reparando este login" : "Não deu para reparar agora", {
        id: t,
        description: busy
          ? "Aguarde alguns segundos e teste o login antes de clicar de novo."
          : `${msg} Se continuar, abra um chamado no suporte.`,
        duration: 9000,
      });
    } finally {
      setRepairing(false);
    }
  };

  const runResync = async () => {
    setResyncing(true);
    try {
      // Só este login é renovado — quem tem vários não perde a taxa paga em
      // outro acesso.
      const res: any = await resyncRenewal({ data: { licenseId } });
      if (res?.ok && res.fixed) toast.success(res.message);
      else toast.warning(res?.message ?? "Nenhum pagamento de servidor encontrado.");
      onDone?.();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao reprocessar a renovação.");
    } finally {
      setResyncing(false);
    }
  };

  // Lê a data real no painel Yaarsa: se lá já está liberado (pagamento manual
  // ou correção do suporte), o site reativa e ajusta a contagem de dias.
  const runPanelSync = async () => {
    setPanelSyncing(true);
    const t = toast.loading("Consultando o painel… a resposta do Yaarsa pode demorar alguns segundos.");
    try {
      const res: any = await syncPanel({ data: { licenseId } });
      if (res?.activated) toast.success(res.message, { id: t });
      else if (res?.confirmed) toast.success(res.message, { id: t });
      else if (res?.missing) toast.error(res.message, { id: t, duration: 8000 });
      else if (res?.unknown) {
        toast.warning(
          res?.message ?? "O painel não respondeu a tempo. Tente de novo em instantes.",
          { id: t },
        );
      } else toast.info(res?.message ?? "Nada para ajustar.", { id: t });
      onDone?.();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao consultar o painel.", { id: t });
    } finally {
      setPanelSyncing(false);
    }
  };






  return (
    <>
      <div data-repair-callout className="mb-3 flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Wrench className="h-4 w-4 shrink-0 text-primary" /> Não consegue logar no BTmob?
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Clique em <strong className="text-foreground">Reparar acesso</strong> para reconferir e recriar seu login no painel em segundos.
            Passo a passo no <Link to="/tutoriais" className="text-primary underline-offset-2 hover:underline">Centro de Treinamento</Link>.
          </p>
        </div>
        <Button
          size="sm"
          disabled={paused || repairing}
          onClick={runRepair}
          className="relative h-9 shrink-0 font-mono text-[10px] uppercase tracking-wider shadow-md"
        >
          {!repairing && <span className="absolute -right-1 -top-1 h-2.5 w-2.5 animate-ping rounded-full bg-primary" />}
          {repairing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Wrench className="mr-1.5 h-3.5 w-3.5" />}
          {repairing ? "Reparando..." : "Reparar acesso"}
        </Button>
      </div>

      <div className="mb-3 flex flex-col gap-3 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" /> Perdeu seu 2FA?
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            O código de 2 fatores do arquivo BTmob fica só no seu aparelho — nem a equipe recupera. Aqui você gera um
            <strong className="text-foreground"> acesso novo</strong> e o antigo é apagado. É um caminho sem volta: leia os avisos antes.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={paused || twoFaRunning}
          onClick={() => { setTwoFaCreds(null); setTwoFaConsent(false); setTwoFaOpen(true); }}
          className="h-9 shrink-0 border-amber-500/50 font-mono text-[10px] uppercase tracking-wider text-amber-300 hover:bg-amber-500/10"
        >
          <ShieldAlert className="mr-1.5 h-3.5 w-3.5" />
          Recriar acesso
        </Button>
      </div>

      <div className="flex flex-wrap gap-2">
        <Link to="/planos">
          <Button
            size="sm"
            variant="outline"
            className="rgb-border h-8 font-mono text-[9px] uppercase tracking-wider"
          >
            <Server className="mr-1.5 h-3.5 w-3.5 text-primary" />
            <span className="rgb-text animate-rgb-text">Renovar servidor</span>
          </Button>
        </Link>
        <Button
          size="sm"
          variant="outline"
          disabled={paused}
          onClick={() => setOpen(true)}
          className="h-8 font-mono text-[9px] uppercase tracking-wider"
        >
          <KeyRound className="mr-1.5 h-3.5 w-3.5 text-primary" />
          Trocar senha do painel
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={resyncing}
          onClick={runResync}
          className="h-8 font-mono text-[9px] uppercase tracking-wider"
        >
          {resyncing ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-primary" />
          ) : (
            <RefreshCw className="mr-1.5 h-3.5 w-3.5 text-primary" />
          )}
          Já paguei o servidor
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={panelSyncing}
          onClick={runPanelSync}
          className="h-8 font-mono text-[9px] uppercase tracking-wider"
        >
          {panelSyncing ? (
            <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin text-primary" />
          ) : (
            <RadioTower className="mr-1.5 h-3.5 w-3.5 text-primary" />
          )}
          Sincronizar com painel
        </Button>
        <Button
          size="sm"
          variant="outline"
          disabled={paused}
          onClick={openServers}
          className="h-8 font-mono text-[9px] uppercase tracking-wider"
        >
          <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5 text-primary" />
          Trocar servidor
        </Button>
      </div>

      <p className="mt-2 flex items-start gap-1.5 font-mono text-[10px] leading-relaxed text-muted-foreground">
        <LifeBuoy className="mt-0.5 h-3 w-3 shrink-0" />
        Pagou a taxa do servidor e a licença continua inativa? Use “Já paguei o servidor” para aplicar o próximo ciclo (dia 20).
      </p>

      <Dialog open={srvOpen} onOpenChange={(o) => { if (srvBusy === null) setSrvOpen(o); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Trocar de servidor</DialogTitle>
            <DialogDescription>
              Sua conta é recriada no servidor escolhido, com a mesma validade e o mesmo login.
              No BTmob você passa a usar o novo IP. Escolha onde quer ficar:
            </DialogDescription>
          </DialogHeader>

          {srvLoading ? (
            <div className="flex justify-center py-8 text-muted-foreground"><Loader2 className="h-5 w-5 animate-spin" /></div>
          ) : (
            <div className="grid gap-2">
              {srvOptions.map((o) => (
                <button
                  key={o.key}
                  type="button"
                  disabled={o.current || !o.available || srvBusy !== null}
                  onClick={() => void chooseServer(o.key)}
                  className="flex items-center gap-3 rounded-lg border border-border p-3 text-left text-sm transition-colors hover:border-primary/40 hover:bg-muted/40 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Server className="h-4 w-4 shrink-0 text-primary" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold text-foreground">
                      {o.label}
                      {o.current && <span className="ml-2 text-xs text-primary">• atual</span>}
                      {!o.available && !o.current && <span className="ml-2 text-xs text-muted-foreground">• indisponível</span>}
                    </span>
                  </span>
                  {srvBusy === o.key && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
                </button>
              ))}
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setSrvOpen(false)} disabled={srvBusy !== null}>Fechar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="font-display">Trocar senha do painel</DialogTitle>
            <DialogDescription>
              A nova senha é aplicada direto no seu login do BTmob. Ela precisa ter maiúscula,
              minúscula, número e um caractere especial (@ # . _ -).
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              type="text"
              autoComplete="off"
              placeholder="Nova senha"
              value={pwd}
              onChange={(e) => setPwd(e.target.value)}
              className="font-mono"
            />
            <ul className="space-y-1">
              {rules.map((r) => (
                <li
                  key={r.id}
                  className={`flex items-center gap-1.5 font-mono text-[10px] ${
                    r.ok ? "text-emerald-400" : "text-muted-foreground"
                  }`}
                >
                  {r.ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                  {r.label}
                </li>
              ))}
            </ul>
            <Input
              type="text"
              autoComplete="off"
              placeholder="Repita a nova senha"
              value={pwd2}
              onChange={(e) => setPwd2(e.target.value)}
              className="font-mono"
            />
            {pwd2.length > 0 && pwd !== pwd2 && (
              <p className="font-mono text-[10px] text-amber-400">As senhas não são iguais.</p>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={saving}>
              Cancelar
            </Button>
            <Button onClick={submitPassword} disabled={saving || !pwdOk || pwd !== pwd2}>
              {saving && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
              Salvar senha
            </Button>
          </DialogFooter>

        </DialogContent>
      </Dialog>

      <Dialog open={twoFaOpen} onOpenChange={(o) => { setTwoFaOpen(o); if (!o) setTwoFaConsent(false); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 font-display">
              <ShieldAlert className="h-5 w-5 text-amber-400" /> Recriar acesso — perdeu o 2FA
            </DialogTitle>
            <DialogDescription>Leia com atenção. Esta ação não tem volta.</DialogDescription>
          </DialogHeader>

          {twoFaCreds ? (
            <div className="space-y-3">
              <p className="text-sm text-emerald-400">
                Acesso recriado! Entre com o login novo e configure o 2FA de novo no app.
              </p>
              <div className="space-y-1 rounded-md border border-border/50 bg-muted/30 p-3 font-mono text-xs break-all">
                <div>usuário: <strong className="text-foreground">{twoFaCreds.username}</strong></div>
                <div>e-mail: <strong className="text-foreground">{twoFaCreds.email}</strong></div>
                <div>senha: <strong className="text-foreground">{twoFaCreds.password}</strong></div>
              </div>
              <p className="text-[11px] text-muted-foreground">
                Guarde o QR/segredo do novo 2FA em local seguro. Você só poderá recriar de novo daqui a {TWOFA_RESET_COOLDOWN_DAYS} dias.
              </p>
              <DialogFooter>
                <Button onClick={() => setTwoFaOpen(false)}>Entendi</Button>
              </DialogFooter>
            </div>
          ) : !twoFaGate.ok ? (
            <div className="space-y-3">
              <p className="text-sm text-amber-300">{twoFaGate.message}</p>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setTwoFaOpen(false)}>Fechar</Button>
              </DialogFooter>
            </div>
          ) : (
            <div className="space-y-3">
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li>• Um <strong className="text-foreground">login totalmente novo</strong> (usuário, e-mail e senha) será gerado para esta licença.</li>
                <li>• O <strong className="text-foreground">login antigo para de funcionar e é apagado</strong> do servidor — não dá pra voltar atrás.</li>
                <li>• Você vai precisar <strong className="text-foreground">configurar o 2FA de novo</strong> no app, com o acesso novo.</li>
                <li>• Depois disso, só poderá recriar de novo <strong className="text-foreground">daqui a {TWOFA_RESET_COOLDOWN_DAYS} dias</strong>.</li>
                <li>• Esse prazo é fixo: <strong className="text-foreground">nem abrindo chamado a equipe consegue adiantar</strong> ou restaurar o 2FA antes do prazo.</li>
              </ul>
              <label className="flex items-start gap-2 text-sm text-foreground">
                <input
                  type="checkbox"
                  checked={twoFaConsent}
                  onChange={(e) => setTwoFaConsent(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-amber-500"
                />
                <span>Li e entendi: meu acesso antigo será apagado e só poderei recriar daqui a {TWOFA_RESET_COOLDOWN_DAYS} dias, sem exceção.</span>
              </label>
              <DialogFooter>
                <Button variant="ghost" onClick={() => setTwoFaOpen(false)} disabled={twoFaRunning}>Cancelar</Button>
                <Button
                  onClick={runReset2fa}
                  disabled={!twoFaConsent || twoFaRunning}
                  className="bg-amber-600 text-white hover:bg-amber-600/90"
                >
                  {twoFaRunning && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
                  Recriar meu acesso
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
