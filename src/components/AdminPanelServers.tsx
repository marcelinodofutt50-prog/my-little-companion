import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Loader2,
  Server,
  ShieldCheck,
  ShieldAlert,
  RotateCcw,
  Plug,
  Save,
  Stethoscope,
  Check,
  X,
  ScrollText,
  Gift,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  adminListPanelServers,
  adminSavePanelServer,
  adminTestPanelServer,
  adminResetPanelServer,
  adminTestCurrentPanel,
  adminFullPanelCheck,
  adminPanelServerLog,
  adminGetTrialPanel,
  adminTrialProvisionAlerts,
  adminSetTrialPanel,
} from "@/lib/panel-servers.functions";

type PanelKey = "v455" | "v457" | "v46" | "batroox";

const PANEL_META: Record<PanelKey, { title: string; hint: string }> = {
  v455: { title: "Servidor 4.5.5", hint: "VPS que gera os logins da versão 4.5.5 / semanal" },
  v457: { title: "Servidor 4.5.7", hint: "VPS que gera os logins da versão 4.5.7" },
  v46: { title: "Servidor 4.6", hint: "VPS que gera os logins da versão 4.6 / lifetime" },
  batroox: { title: "Servidor BATROOX", hint: "VPS própria da BATROOX (migração e vitalício BATROOX)" },
};

/** Rótulo curto por painel (registro de eventos, resumos). */
const PANEL_SHORT: Record<string, string> = {
  v455: "4.5.5",
  v457: "4.5.7",
  v46: "4.6",
  batroox: "BATROOX",
};

/** Ordem fixa em que os servidores aparecem na tela. */
const PANEL_ORDER: PanelKey[] = ["v455", "v457", "v46", "batroox"];

type Row = {
  panel: PanelKey;
  label: string;
  baseUrl: string;
  adminKeyMasked: string | null;
  adminKeyBroken: boolean;
  notes: string | null;
  isActive: boolean;
  updatedAt: string;
  updatedByEmail: string | null;
  lastTestAt: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
};

type Draft = { label: string; baseUrl: string; adminKey: string; notes: string };

export function AdminPanelServers() {
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [effective, setEffective] = useState<Record<string, string>>({});
  const [envFallback, setEnvFallback] = useState<Record<string, string | null>>({});
  const [effectiveIp, setEffectiveIp] = useState<Record<string, string>>({});
  const [source, setSource] = useState<Record<string, string>>({});
  const [drafts, setDrafts] = useState<Record<PanelKey, Draft>>({
    v455: { label: "", baseUrl: "", adminKey: "", notes: "" },
    v457: { label: "", baseUrl: "", adminKey: "", notes: "" },
    v46: { label: "", baseUrl: "", adminKey: "", notes: "" },
    batroox: { label: "", baseUrl: "", adminKey: "", notes: "" },
  });
  const [busy, setBusy] = useState<string | null>(null);
  const [trial, setTrial] = useState<{
    choice: "auto" | PanelKey;
    effective: PanelKey;
    available: Record<string, boolean>;
  } | null>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [checks, setChecks] = useState<
    Record<
      string,
      {
        ok: boolean;
        message: string;
        serverIp: string;
        baseUrl?: string;
        source?: string;
        durationMs?: number;
        finishedAt?: string;
        testAccount?: { username: string; email: string } | null;
        steps: { step: string; ok: boolean; detail: string; ms?: number }[];
      }
    >
  >({});

  const listFn = useServerFn(adminListPanelServers);
  const saveFn = useServerFn(adminSavePanelServer);
  const testFn = useServerFn(adminTestPanelServer);
  const resetFn = useServerFn(adminResetPanelServer);
  const testCurrentFn = useServerFn(adminTestCurrentPanel);
  const fullCheckFn = useServerFn(adminFullPanelCheck);
  const logFn = useServerFn(adminPanelServerLog);
  const trialPanelFn = useServerFn(adminGetTrialPanel);
  const alertsFn = useServerFn(adminTrialProvisionAlerts);
  const [trialAlerts, setTrialAlerts] = useState<any[]>([]);
  const setTrialPanelFn = useServerFn(adminSetTrialPanel);

  async function load() {
    setLoading(true);
    try {
      const res: any = await listFn();
      setRows(res.rows ?? []);
      setEffective(res.effective ?? {});
      setEnvFallback(res.envFallback ?? {});
      setEffectiveIp(res.effectiveIp ?? {});
      setSource(res.source ?? {});
      try {
        const tp: any = await trialPanelFn();
        setTrial(tp);
      } catch {
        /* opcional */
      }
      try {
        const al: any = await alertsFn();
        setTrialAlerts(al.alerts ?? []);
      } catch {
        /* alertas são opcionais */
      }
      try {
        const lg: any = await logFn();
        setEvents(lg.events ?? []);
      } catch {
        /* log é opcional */
      }
      setDrafts((prev) => {
        const next = { ...prev };
        for (const r of (res.rows ?? []) as Row[]) {
          next[r.panel] = {
            label: r.label ?? "",
            baseUrl: r.baseUrl ?? "",
            adminKey: "",
            notes: r.notes ?? "",
          };
        }
        return next;
      });
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao carregar servidores");
    }
    setLoading(false);
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function chooseTrialPanel(panel: "auto" | PanelKey) {
    setBusy(`trial-${panel}`);
    try {
      const res: any = await setTrialPanelFn({ data: { panel } });
      if (res.ok) {
        toast.success(
          panel === "auto"
            ? "Os próximos testes grátis voltam a usar a escolha automática."
            : `Os próximos testes grátis serão criados no ${PANEL_META[res.effective as PanelKey].title}.`,
        );
        setTrial((t) => (t ? { ...t, choice: panel, effective: res.effective } : t));
      } else {
        toast.error(res.message ?? "Não consegui salvar a escolha.");
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao salvar a escolha");
    }
    setBusy(null);
  }

  function setDraft(panel: PanelKey, patch: Partial<Draft>) {
    setDrafts((d) => ({ ...d, [panel]: { ...d[panel], ...patch } }));
  }

  async function testDraft(panel: PanelKey) {
    const d = drafts[panel];
    if (!d.baseUrl.trim() || !d.adminKey.trim()) {
      toast.info("Preencha endereço e admin key para testar");
      return;
    }
    setBusy(`test-${panel}`);
    try {
      const res: any = await testFn({
        data: { baseUrl: d.baseUrl.trim(), adminKey: d.adminKey.trim() },
      });
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
    } catch (e: any) {
      toast.error(e?.message ?? "Falha no teste");
    }
    setBusy(null);
  }

  async function save(panel: PanelKey, skipTest = false) {
    const d = drafts[panel];
    if (!d.baseUrl.trim()) {
      toast.info("Informe o endereço/IP do servidor");
      return;
    }
    const existing = rows.find((r) => r.panel === panel);
    if (!existing && !d.adminKey.trim()) {
      toast.info("Informe a admin key do novo servidor");
      return;
    }
    setBusy(`save-${panel}`);
    try {
      const res: any = await saveFn({
        data: {
          panel,
          label: d.label.trim(),
          baseUrl: d.baseUrl.trim(),
          adminKey: d.adminKey.trim() || null,
          notes: d.notes.trim() || null,
          isActive: true,
          skipTest,
        },
      });
      if (res.check) setChecks((c) => ({ ...c, [panel]: res.check }));
      if (res.saved) {
        toast.success(res.message ?? "Servidor salvo");
        setDraft(panel, { adminKey: "" });
        await load();
      } else {
        toast.error(res.message ?? "Não foi possível salvar");
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao salvar");
    }
    setBusy(null);
  }

  async function resetPanel(panel: PanelKey) {
    setBusy(`reset-${panel}`);
    try {
      await resetFn({ data: { panel } });
      toast.success("Voltou a usar a configuração padrão do ambiente");
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha ao resetar");
    }
    setBusy(null);
  }

  async function testCurrent(panel: PanelKey) {
    setBusy(`live-${panel}`);
    try {
      const res: any = await testCurrentFn({ data: { panel } });
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha no teste");
    }
    setBusy(null);
  }

  function copyReport(panel: PanelKey) {
    const c = checks[panel];
    if (!c) return;
    const lines = [
      `Verificação completa — painel ${panel}`,
      `Resultado: ${c.ok ? "APROVADO" : "REPROVADO"}`,
      `Mensagem: ${c.message}`,
      `Endereço: ${c.baseUrl ?? "—"}${c.source ? ` (origem: ${c.source})` : ""}`,
      `IP entregue ao cliente: ${c.serverIp || "—"}`,
      c.testAccount ? `Conta de teste: ${c.testAccount.username} / ${c.testAccount.email}` : "",
      typeof c.durationMs === "number" ? `Duração: ${(c.durationMs / 1000).toFixed(1)}s` : "",
      c.finishedAt ? `Concluído em: ${new Date(c.finishedAt).toLocaleString("pt-BR")}` : "",
      "",
      ...c.steps.map(
        (st) =>
          `${st.ok ? "[OK]" : "[FALHA]"} ${st.step} — ${st.detail}${
            typeof st.ms === "number" ? ` (${st.ms}ms)` : ""
          }`,
      ),
    ].filter(Boolean);
    navigator.clipboard
      .writeText(lines.join("\n"))
      .then(() => toast.success("Relatório copiado"))
      .catch(() => toast.error("Não consegui copiar o relatório"));
  }

  async function fullCheck(panel: PanelKey) {
    setBusy(`full-${panel}`);
    try {
      const d = drafts[panel];
      const existing = rows.find((r) => r.panel === panel);
      const usingDraft = !!(d.baseUrl.trim() && d.adminKey.trim());
      if (!usingDraft && !existing) {
        toast.info("Preencha endereço e admin key abaixo para verificar este servidor.");
        setBusy(null);
        return;
      }
      const res: any = await fullCheckFn({
        data: usingDraft
          ? { panel, baseUrl: d.baseUrl.trim(), adminKey: d.adminKey.trim() }
          : { panel },
      });
      setChecks((c) => ({ ...c, [panel]: res }));
      if (res.ok) toast.success(res.message);
      else toast.error(res.message);
      await load();
    } catch (e: any) {
      toast.error(e?.message ?? "Falha na verificação");
    }
    setBusy(null);
  }

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-6 font-mono text-xs text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> carregando servidores…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border/60 bg-card/40 p-4">
        <div className="flex items-center gap-2 font-mono text-sm">
          <Server className="h-4 w-4 text-primary" />
          <span className="font-semibold">Servidores dos painéis (VPS)</span>
        </div>
        <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
          Troque a VPS de qualquer versão sem precisar de deploy. O que você salvar aqui passa a
          valer imediatamente para emissão, renovação, troca de senha e remoção de logins. A admin
          key é guardada criptografada e nunca aparece de volta na tela.
        </p>
        <div className="mt-3 rounded border border-amber-500/30 bg-amber-500/10 p-3 font-mono text-[11px] leading-relaxed text-amber-200">
          <span className="font-semibold">Verificação completa:</span> para ter certeza de que uma
          VPS está pronta para vender, clique no botão{" "}
          <span className="inline-flex items-center gap-1 rounded bg-background/60 px-1.5 py-0.5 font-semibold text-foreground">
            <Stethoscope className="h-3 w-3" /> Verificação completa
          </span>{" "}
          ao lado de cada servidor. Ele simula uma compra real (cria o login, define a senha,
          estende a validade e apaga tudo no fim). Só libere vendas quando aparecer{" "}
          <span className="font-semibold text-primary">Pronto para vender</span>.
        </div>
      </div>

      {trialAlerts.length > 0 && (
        <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-4">
          <div className="font-mono text-sm font-semibold text-destructive">
            Testes grátis que falharam ({trialAlerts.length})
          </div>
          <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
            Nenhuma licença foi gerada nestes casos — o painel recusou a criação da conta.
            Se aparecer <span className="font-semibold">cota cheia</span>, libere espaço na VPS ou
            aponte os próximos testes para outro servidor abaixo.
          </p>
          <ul className="mt-2 space-y-1 font-mono text-[11px]">
            {trialAlerts.map((a) => (
              <li key={a.id} className="rounded border border-border/50 bg-background/40 px-2 py-1">
                <span className="text-muted-foreground">
                  {new Date(a.at).toLocaleString("pt-BR")}
                </span>{" "}
                <span className={a.limitHit ? "font-semibold text-amber-300" : "text-foreground"}>
                  {a.limitHit ? "cota cheia" : "painel indisponível"}
                </span>{" "}
                <span className="text-muted-foreground">
                  · {(a.panels ?? []).join(", ") || "—"} · {a.reason?.slice(0, 120)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="rounded-lg border border-primary/30 bg-card/40 p-4">
        <div className="flex items-center gap-2 font-mono text-sm">
          <Gift className="h-4 w-4 text-primary" />
          <span className="font-semibold">Servidor dos próximos testes grátis</span>
        </div>
        <p className="mt-1 font-mono text-[11px] leading-relaxed text-muted-foreground">
          Escolha em qual VPS os próximos trials serão criados. Vale na hora, sem deploy. Os testes
          já criados continuam no servidor de origem.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {(["auto", "v455", "v457", "v46"] as const).map((opt) => {
            const active = (trial?.choice ?? "auto") === opt;
            const disabled =
              busy !== null || (opt !== "auto" && trial ? !trial.available[opt] : false);
            return (
              <Button
                key={opt}
                size="sm"
                variant={active ? "default" : "outline"}
                disabled={disabled}
                onClick={() => chooseTrialPanel(opt)}
                className="font-mono text-[10px] uppercase"
              >
                {busy === `trial-${opt}` && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />}
                {opt === "auto" ? "Automático" : PANEL_META[opt].title}
              </Button>
            );
          })}
        </div>
        <p className="mt-2 font-mono text-[11px] text-muted-foreground">
          Em uso agora:{" "}
          <span className="text-foreground">
            {trial ? PANEL_META[trial.effective].title : "carregando…"}
          </span>
        </p>
      </div>

      <div className="rounded-lg border border-border/60 bg-card/40 p-3">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <span className="font-semibold text-foreground">Resumo:</span>
          {PANEL_ORDER.map((p) => {
            const r = rows.find((x) => x.panel === p);
            const ok = r?.lastTestOk === true;
            const failed = r?.lastTestOk === false;
            return (
              <span
                key={p}
                className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 ${
                  ok
                    ? "border-primary/40 text-primary"
                    : failed
                      ? "border-danger/40 text-danger"
                      : "border-border text-muted-foreground"
                }`}
                title={
                  ok
                    ? "último teste passou"
                    : failed
                      ? "último teste falhou"
                      : "ainda sem verificação"
                }
              >
                {ok ? (
                  <ShieldCheck className="h-3 w-3" />
                ) : failed ? (
                  <ShieldAlert className="h-3 w-3" />
                ) : (
                  <Server className="h-3 w-3" />
                )}
                {PANEL_SHORT[p]}
              </span>
            );
          })}
          <span className="text-muted-foreground">
            · {rows.filter((r) => r.lastTestOk === true).length}/{PANEL_ORDER.length} prontos para
            vender
          </span>
        </div>
      </div>

      {PANEL_ORDER.map((panel) => {
        const row = rows.find((r) => r.panel === panel);
        const d = drafts[panel];
        const meta = PANEL_META[panel];
        const status = row?.lastTestOk === true ? "ok" : row?.lastTestOk === false ? "fail" : "unknown";
        return (
          <div key={panel} className="rounded-lg border border-border/60 bg-card/40 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="font-mono text-sm font-semibold">{meta.title}</div>
                <div className="font-mono text-[11px] text-muted-foreground">{meta.hint}</div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                    status === "ok"
                      ? "bg-primary/10 text-primary"
                      : status === "fail"
                        ? "bg-danger/10 text-danger"
                        : "bg-muted/40 text-muted-foreground"
                  }`}
                >
                  {status === "ok" ? (
                    <>
                      <ShieldCheck className="h-3 w-3" /> pronto para vender
                    </>
                  ) : status === "fail" ? (
                    <>
                      <ShieldAlert className="h-3 w-3" /> precisa de atenção
                    </>
                  ) : (
                    <>
                      <Stethoscope className="h-3 w-3" /> sem verificação
                    </>
                  )}
                </span>
                {row ? (
                  <span className="rounded border border-primary/40 px-2 py-0.5 font-mono text-[10px] text-primary">
                    configurado no painel
                  </span>
                ) : (
                  <span className="rounded border border-border px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                    usando ambiente
                  </span>
                )}
                <Button
                  size="sm"
                  onClick={() => fullCheck(panel)}
                  disabled={busy === `full-${panel}`}
                  title="Simula uma compra real: cria o login, ajusta validade, define senha e apaga no fim"
                >
                  {busy === `full-${panel}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Stethoscope className="h-3.5 w-3.5" />
                  )}
                  Verificação completa
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => testCurrent(panel)}
                  disabled={busy === `live-${panel}`}
                >
                  {busy === `live-${panel}` ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Plug className="h-3.5 w-3.5" />
                  )}
                  Testar atual
                </Button>
              </div>
            </div>

            <div className="mt-3 space-y-1 font-mono text-[11px] text-muted-foreground">
              <div>
                em uso agora: <span className="text-foreground">{effective[panel] || "—"}</span>{" "}
                <span className="opacity-70">
                  (
                  {source[panel] === "painel"
                    ? "definido aqui"
                    : source[panel] === "ambiente"
                      ? "variável de ambiente"
                      : "padrão do código"}
                  )
                </span>
              </div>
              <div>
                IP entregue ao cliente:{" "}
                <span className="text-foreground">{effectiveIp[panel] || "—"}</span>
              </div>
              {row?.adminKeyMasked && (
                <div>
                  admin key: <span className="text-foreground">{row.adminKeyMasked}</span>
                </div>
              )}
              {row?.adminKeyBroken && (
                <div className="text-danger">
                  a chave salva não pôde ser lida (LICENSE_ENC_KEY mudou) — salve a admin key de
                  novo
                </div>
              )}
              {!row && envFallback[panel] && <div>ambiente: {envFallback[panel]}</div>}
              {row?.lastTestAt && (
                <div className="flex items-center gap-1">
                  {row.lastTestOk ? (
                    <ShieldCheck className="h-3 w-3 text-primary" />
                  ) : (
                    <ShieldAlert className="h-3 w-3 text-danger" />
                  )}
                  último teste {new Date(row.lastTestAt).toLocaleString("pt-BR")} —{" "}
                  {row.lastTestMessage}
                </div>
              )}
              {row?.updatedByEmail && <div>alterado por {row.updatedByEmail}</div>}
            </div>

            {checks[panel] && (
              <div
                className={`mt-3 rounded border p-3 font-mono text-[11px] ${
                  checks[panel].ok
                    ? "border-primary/40 bg-primary/5"
                    : "border-danger/40 bg-danger/5"
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="font-semibold">
                    {checks[panel].ok ? "Pronto para vender" : "Não está pronto"} —{" "}
                    {checks[panel].message}
                  </div>
                  <button
                    type="button"
                    onClick={() => copyReport(panel)}
                    className="shrink-0 rounded border border-border/60 px-2 py-1 text-[10px] uppercase tracking-wide hover:bg-muted/40"
                  >
                    copiar relatório
                  </button>
                </div>
                <div className="mb-2 space-y-0.5 text-muted-foreground">
                  <div>
                    endereço: {checks[panel].baseUrl ?? "—"}
                    {checks[panel].source
                      ? ` (origem: ${
                          checks[panel].source === "formulario"
                            ? "dados digitados agora (ainda não salvos)"
                            : checks[panel].source
                        })`
                      : ""}
                  </div>
                  <div>IP entregue ao cliente: {checks[panel].serverIp || "—"}</div>
                  {checks[panel].testAccount && (
                    <div>
                      conta de teste usada e apagada: {checks[panel].testAccount!.username} /{" "}
                      {checks[panel].testAccount!.email}
                    </div>
                  )}
                  {typeof checks[panel].durationMs === "number" && (
                    <div>
                      duração: {(checks[panel].durationMs! / 1000).toFixed(1)}s
                      {checks[panel].finishedAt
                        ? ` — ${new Date(checks[panel].finishedAt!).toLocaleString("pt-BR")}`
                        : ""}
                    </div>
                  )}
                </div>
                <ul className="space-y-1">
                  {checks[panel].steps.map((st, i) => (
                    <li key={i} className="flex items-start gap-2">
                      {st.ok ? (
                        <Check className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                      ) : (
                        <X className="mt-0.5 h-3 w-3 shrink-0 text-danger" />
                      )}
                      <span>
                        {st.step} — <span className="text-muted-foreground">{st.detail}</span>
                        {typeof st.ms === "number" && (
                          <span className="text-muted-foreground/70"> ({st.ms}ms)</span>
                        )}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <div>
                <label className="font-mono text-[10px] uppercase text-muted-foreground">
                  Apelido
                </label>
                <Input
                  value={d.label}
                  onChange={(e) => setDraft(panel, { label: e.target.value })}
                  placeholder="ex.: VPS Contabo 2026"
                  className="font-mono text-xs"
                />
              </div>
              <div>
                <label className="font-mono text-[10px] uppercase text-muted-foreground">
                  Endereço / IP do servidor
                </label>
                <Input
                  value={d.baseUrl}
                  onChange={(e) => setDraft(panel, { baseUrl: e.target.value })}
                  placeholder="ex.: 191.96.78.81 ou http://meu-host/yaarsa/proxy.php"
                  className="font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-mono text-[10px] uppercase text-muted-foreground">
                  Admin key {row ? "(deixe vazio para manter a atual)" : ""}
                </label>
                <Input
                  value={d.adminKey}
                  onChange={(e) => setDraft(panel, { adminKey: e.target.value })}
                  type="password"
                  autoComplete="new-password"
                  placeholder="chave administrativa do painel"
                  className="font-mono text-xs"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-mono text-[10px] uppercase text-muted-foreground">
                  Observações
                </label>
                <Textarea
                  value={d.notes}
                  onChange={(e) => setDraft(panel, { notes: e.target.value })}
                  rows={2}
                  placeholder="ex.: provedor, data da migração, limite de contas"
                  className="font-mono text-xs"
                />
              </div>
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => testDraft(panel)}
                disabled={busy === `test-${panel}`}
              >
                {busy === `test-${panel}` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plug className="h-3.5 w-3.5" />
                )}
                Testar conexão
              </Button>
              <Button size="sm" onClick={() => save(panel)} disabled={busy === `save-${panel}`}>
                {busy === `save-${panel}` ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                Salvar e usar
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => save(panel, true)}
                disabled={busy === `save-${panel}`}
                title="Grava mesmo que o teste falhe (use só se souber o que está fazendo)"
              >
                Forçar sem testar
              </Button>
              {row && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => resetPanel(panel)}
                  disabled={busy === `reset-${panel}`}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Voltar ao padrão
                </Button>
              )}
            </div>
          </div>
        );
      })}

      <div className="rounded-lg border border-border/60 bg-card/40 p-4">
        <div className="flex items-center gap-2 font-mono text-sm">
          <ScrollText className="h-4 w-4 text-primary" />
          <span className="font-semibold">Registro de verificações e trocas</span>
        </div>
        <p className="mt-1 font-mono text-[11px] text-muted-foreground">
          Toda verificação completa e toda troca de VPS fica registrada aqui, com quem fez, quando e
          o resultado de cada passo. Trocas reprovadas são desfeitas automaticamente.
        </p>
        {events.length === 0 ? (
          <div className="mt-3 font-mono text-[11px] text-muted-foreground">
            nenhum registro ainda
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {events.map((ev) => (
              <li key={ev.id} className="rounded border border-border/50 p-2 font-mono text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  {ev.ok ? (
                    <ShieldCheck className="h-3 w-3 text-primary" />
                  ) : (
                    <ShieldAlert className="h-3 w-3 text-danger" />
                  )}
                  <span className="font-semibold">{ev.action}</span>
                  <span className="text-muted-foreground">
                    {PANEL_SHORT[ev.panel] ?? ev.panel}
                  </span>
                  <span className="text-muted-foreground">
                    {new Date(ev.at).toLocaleString("pt-BR")}
                  </span>
                  {ev.actor && <span className="text-muted-foreground">por {ev.actor}</span>}
                </div>
                <div className="mt-1 text-muted-foreground">{ev.message}</div>
                {ev.steps && (
                  <ul className="mt-1 space-y-0.5">
                    {ev.steps.map((st: any, i: number) => (
                      <li key={i} className="flex items-start gap-1">
                        {st.ok ? (
                          <Check className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                        ) : (
                          <X className="mt-0.5 h-3 w-3 shrink-0 text-danger" />
                        )}
                        <span>
                          {st.step} — <span className="text-muted-foreground">{st.detail}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
