// Server-only helpers for Yaarsa integration and license credential encryption.
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";

// Yaarsa expire_date format: YYYY-MM-DD.
function yesterdayYMD(): string {
  const d = new Date(); d.setDate(d.getDate() - 1);
  return d.toISOString().slice(0, 10);
}


// ============================================================================
// MULTI-PANEL SUPPORT
// ----------------------------------------------------------------------------
// We talk to up to three Yaarsa VPS instances:
//   - v455: weekly panel  (Shadow 4.5.5)  → YAARSA_V455_BASE_URL + YAARSA_V455_ADMIN_KEY
//   - v457: original panel (Shadow 4.5.7)  → YAARSA_BASE_URL + YAARSA_ADMIN_KEY
//   - v46 : newer panel   (Shadow 4.6+)    → YAARSA_V46_BASE_URL + YAARSA_V46_ADMIN_KEY
// Every public helper accepts an optional `panel` argument. When omitted we
// default to `v457` (the original panel) so old call sites keep working.
// ============================================================================
export type YaarsaPanel = "v455" | "v457" | "v46" | "batroox";
export const ALL_PANELS: YaarsaPanel[] = ["v455", "v457", "v46", "batroox"];

/**
 * Painel onde os próximos testes grátis serão criados.
 * O admin escolhe pelo site; "auto" mantém a regra padrão (semanal).
 */
export async function resolveTrialPanel(): Promise<YaarsaPanel> {
  await refreshPanelOverrides();

  // Servidores marcados "em manutenção" pela equipe são pulados: não adianta
  // o painel estar configurado se está fora do ar. Sem isso, o trial (e o
  // "recriar trial") tentava criar num servidor offline e dava timeout.
  let maint: Record<string, boolean> = {};
  try {
    const { getSetting } = await import("@/lib/app-settings.server");
    maint = (await getSetting<Record<string, boolean>>("panel_maintenance")) ?? {};
  } catch {
    // sem configuração de manutenção: nenhum painel bloqueado
  }
  const online = (p: YaarsaPanel) => (hasPanelServer(p) || isPanelUsable(p)) && !maint[p];

  try {
    const { getTrialPanelChoice } = await import("@/lib/app-settings.server");
    const choice = await getTrialPanelChoice();
    if (choice !== "auto" && online(choice)) return choice;
  } catch {
    // sem configuração: segue a regra padrão
  }

  const fallback = panelFromPlanSlug("trial");
  if (online(fallback)) return fallback;
  // Último recurso: qualquer painel que não esteja em manutenção (prioriza o 4.6,
  // que costuma estar de pé). Se nada estiver, devolve o padrão pra dar erro claro.
  for (const p of ["v46", "v455", "v457"] as YaarsaPanel[]) {
    if (online(p)) return p;
  }
  return fallback;
}

/** Semanal só vai para a VPS 4.5.5 quando existe uma configurada. */
function weeklyPanel(): YaarsaPanel {
  return hasPanelServer("v455") ? "v455" : "v457";
}

export function panelFromTier(tier: string | null | undefined): YaarsaPanel {
  if (tier === "lifetime_46") return "v46";
  if (tier === "weekly") return weeklyPanel();
  return "v457";
}

export function panelFromPlanSlug(slug: string | null | undefined): YaarsaPanel {
  if (!slug) return "v457";
  const s = slug.toLowerCase();
  // BATROOX roda numa VPS própria; seus planos (migração/vitalício BATROOX)
  // vivem nesse painel. Vem antes de "lifetime" porque o vitalício BATROOX
  // também contém "lifetime" e cairia na 4.6.
  if (s.includes("batroox")) return "batroox";
  if (s.includes("lifetime") || s.includes("kraken")) return "v46";
  if (s.includes("7d") || s.includes("week") || s.includes("seman") || s === "trial")
    return weeklyPanel();
  return "v457";
}

/**
 * Versões assíncronas: garantem que os overrides do banco (`panel_servers`)
 * estejam carregados ANTES de decidir o painel. Sem isso, num worker "frio" o
 * plano semanal cairia na 4.5.7 mesmo com a VPS 4.5.5 cadastrada no admin.
 * Use sempre estas em fluxos de entrega (webhook, cripto, admin).
 */
export async function resolvePanelFromPlanSlug(slug: string | null | undefined): Promise<YaarsaPanel> {
  await refreshPanelOverrides();
  return panelFromPlanSlug(slug);
}

export async function resolvePanelFromTier(tier: string | null | undefined): Promise<YaarsaPanel> {
  await refreshPanelOverrides();
  return panelFromTier(tier);
}


type PanelConfig = { baseEnv: string; keyEnv: string; defaultUrl: string };
const PANEL_CONFIG: Record<YaarsaPanel, PanelConfig> = {
  v455: {
    baseEnv: "YAARSA_V455_BASE_URL",
    keyEnv: "YAARSA_V455_ADMIN_KEY",
    // Sem VPS própria da 4.5.5 ainda: cai no painel 4.5.7.
    defaultUrl: "http://191-96-78-81.sslip.io/yaarsa/proxy.php",
  },
  v457: {
    baseEnv: "YAARSA_BASE_URL",
    keyEnv: "YAARSA_ADMIN_KEY",
    defaultUrl: "http://191-96-78-81.sslip.io/yaarsa/proxy.php",
  },
  v46: {
    baseEnv: "YAARSA_V46_BASE_URL",
    keyEnv: "YAARSA_V46_ADMIN_KEY",
    defaultUrl: "http://200.9.154.103.sslip.io/yaarsa/proxy.php",
  },
  // BATROOX: VPS própria, separada das demais. Sem defaultUrl: o endereço e a
  // admin key são cadastrados pelo admin em "Servidores / Painéis" (tabela
  // panel_servers) ou pelas envs abaixo. Enquanto não houver endereço, o painel
  // fica "não utilizável" e nenhum fluxo tenta criar conta nele.
  batroox: {
    baseEnv: "YAARSA_BATROOX_BASE_URL",
    keyEnv: "YAARSA_BATROOX_ADMIN_KEY",
    defaultUrl: "",
  },
};

// Overrides vindos do banco (tabela `panel_servers`), preenchidos por
// `refreshPanelOverrides()` antes de cada operação. Permite ao admin trocar de
// VPS pelo painel, sem redeploy. Sem override, valem as variáveis de ambiente.
type PanelRuntime = { baseUrl?: string; adminKey?: string };
const runtimeOverrides: Record<YaarsaPanel, PanelRuntime> = { v455: {}, v457: {}, v46: {}, batroox: {} };

// Configuração "fixada" temporariamente (usada pela verificação com os dados
// que o admin acabou de digitar, antes de salvar). Enquanto estiver fixada,
// nem o banco nem o ambiente sobrescrevem esses valores.
const pinnedOverrides: Partial<Record<YaarsaPanel, PanelRuntime>> = {};

/** Roda `fn` usando um endereço/admin key temporários para o painel. */
export async function withPanelConfig<T>(
  panel: YaarsaPanel,
  cfg: { baseUrl: string; adminKey: string },
  fn: () => Promise<T>,
): Promise<T> {
  pinnedOverrides[panel] = { baseUrl: cfg.baseUrl.trim(), adminKey: cfg.adminKey.trim() };
  try {
    return await fn();
  } finally {
    delete pinnedOverrides[panel];
  }
}

function effective(panel: YaarsaPanel): PanelRuntime {
  return pinnedOverrides[panel] ?? runtimeOverrides[panel];
}

/** Existe VPS configurada (banco ou ambiente) para esse painel? */
export function hasPanelServer(panel: YaarsaPanel): boolean {
  return !!(effective(panel).baseUrl || process.env[PANEL_CONFIG[panel].baseEnv]);
}

/**
 * Dá para OPERAR nesse painel? Diferente de `hasPanelServer`: mesmo sem VPS
 * própria, a 4.5.5 aponta para a mesma máquina da 4.5.7 e funciona com a
 * mesma admin key. Sem isso, licenças marcadas como 4.5.5 eram simplesmente
 * puladas em todos os fluxos (reparo, senha, sincronização).
 */
export function isPanelUsable(panel: YaarsaPanel): boolean {
  try {
    return !!panelBaseUrl(panel) && !!yaarsaAdminKey(panel);
  } catch {
    return false;
  }
}


export async function refreshPanelOverrides(force = false): Promise<void> {
  try {
    const { loadPanelOverrides } = await import("@/lib/panel-servers.server");
    const map = await loadPanelOverrides(force);
    for (const p of ALL_PANELS) {
      const o = map.get(p);
      runtimeOverrides[p] = o ? { baseUrl: o.baseUrl, adminKey: o.adminKey } : {};
    }
  } catch (e) {
    console.warn("[yaarsa] overrides indisponíveis, usando ambiente:", (e as Error)?.message);
  }
}

/** Endereço efetivo do painel (formulário > banco > ambiente > padrão). */
export function panelBaseUrl(panel: YaarsaPanel): string {
  const cfg = PANEL_CONFIG[panel];
  return (effective(panel).baseUrl || process.env[cfg.baseEnv] || cfg.defaultUrl).trim();
}


/**
 * IP/host efetivo do painel — derivado do endereço realmente em uso.
 * É esse valor que vai para `licenses.server_ip` (o que o cliente digita no
 * app). Nunca use IP fixo no código: se o admin trocar a VPS, o cliente
 * precisa receber o endereço novo automaticamente.
 */
export function panelServerHost(panel: YaarsaPanel): string {
  const raw = panelBaseUrl(panel);
  let host = raw
    .trim()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split("?")[0];
  host = host.replace(/:\d+$/, "");
  // formatos sslip.io: 1.2.3.4.sslip.io  ou  1-2-3-4.sslip.io
  const m = host.match(/^((?:\d{1,3}[.-]){3}\d{1,3})\.sslip\.io$/i);
  if (m) return m[1].replace(/-/g, ".");
  return host;
}

/** Versão assíncrona: garante que os overrides do banco estejam carregados. */
export async function resolvePanelServerHost(panel: YaarsaPanel): Promise<string> {
  await refreshPanelOverrides();
  return panelServerHost(panel);
}

/** Origem da configuração atual do painel (para diagnóstico no admin). */
export function panelConfigSource(panel: YaarsaPanel): "formulario" | "painel" | "ambiente" | "padrao" {
  if (pinnedOverrides[panel]?.baseUrl) return "formulario";
  if (runtimeOverrides[panel].baseUrl) return "painel";
  if (process.env[PANEL_CONFIG[panel].baseEnv]) return "ambiente";
  return "padrao";
}


// Resolve the Yaarsa API endpoints for a given panel.
// Honor the configured URL as-is when it points to a callable .php entry
// (e.g. /yaarsa/proxy.php or /yaarsa/private/createacc.php). Only reject the
// admin-UI path (create9999.php) and normalize bare hosts to /yaarsa/proxy.php
// (with private/createacc.php as a secondary fallback).
export function yaarsaEndpointsFor(rawBase: string): string[] {
  const configured = rawBase.trim().replace(/\/+$/, "");
  const raw = /^https?:\/\//i.test(configured) ? configured : `http://${configured}`;

  const isAdminUi = /create9999\.php/i.test(raw);
  const isCallablePhp = /\.php($|\?)/i.test(raw) && !isAdminUi;

  // Raiz (esquema + host) e diretório do caminho informado. O diretório cobre
  // painéis que NÃO ficam em /yaarsa/ — ex.: BATROOX/EVLF, cuja API mora em
  // /web/user/ e cujo arquivo de criação é create999.php (não proxy.php).
  const rootMatch = raw.match(/^(https?:\/\/[^/]+)/i);
  const root = (rootMatch ? rootMatch[1] : raw).replace(/\/+$/, "");
  const dir = raw.replace(/\/[^/]*\.php($|\?).*$/i, "").replace(/\/+$/, "");

  const endpoints: string[] = [];
  if (isCallablePhp) {
    endpoints.push(raw);
    // Add the sibling endpoint as a fallback in case the configured one is down.
    const host = raw.replace(/\/yaarsa\/.*$/i, "").replace(/\/+$/, "");
    if (/proxy\.php/i.test(raw)) endpoints.push(`${host}/yaarsa/private/createacc.php`);
    else endpoints.push(`${host}/yaarsa/proxy.php`);
  } else {
    const host = raw.replace(/\/yaarsa\/.*$/i, "").replace(/\/+$/, "");
    endpoints.push(`${host}/yaarsa/proxy.php`);
    endpoints.push(`${host}/yaarsa/private/createacc.php`);
    endpoints.push(`${host}/proxy.php`);
    endpoints.push(`${host}/createacc.php`);
    endpoints.push(`${host}/proxy.php`);
    endpoints.push(`${host}/createacc.php`);
  }

  // Rotas extras por pasta: varre, na MESMA pasta do endereço informado, na
  // raiz e em /web/private/ e /web/, os nomes prováveis do arquivo de API de
  // licença. O EVLF/BATROOX fica em /web/private/ e usa nomes próprios (não
  // proxy.php). Vêm DEPOIS dos caminhos clássicos, então não mudam os painéis
  // que já funcionam — só acrescentam candidatos para quando nenhum responde.
  // 404 (arquivo inexistente) não bane IP; só errar o adminkey no arquivo certo
  // conta como falha, então varrer nomes inexistentes é seguro.
  const sweepFiles = [
    "create999.php",
    "create9999.php",
    "createacc.php",
    "license_api.php",
    "licenseapi.php",
    "bt483_license_api.php",
    "proxy.php",
  ];
  const sweepBases = [dir, `${root}/web/private`, `${root}/web`, root];
  for (const base of sweepBases) {
    if (!base) continue;
    for (const f of sweepFiles) endpoints.push(`${base}/${f}`);
  }

  const seen = new Set<string>();
  return endpoints.filter((u) => {
    const k = u.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// Lembra qual caminho respondeu por último em cada painel e tenta ele
// primeiro. Antes, 151.x e 190.x davam 404 no proxy.php em TODA chamada
// antes de cair no caminho certo, dobrando o tempo do reparo.
const preferredEndpoint: Partial<Record<YaarsaPanel, string>> = {};
export function rememberWorkingEndpoint(panel: YaarsaPanel, url: string) {
  preferredEndpoint[panel] = url;
}

function yaarsaEndpoints(panel: YaarsaPanel): string[] {
  const list = yaarsaEndpointsFor(panelBaseUrl(panel));
  const pref = preferredEndpoint[panel];
  if (pref && list.includes(pref)) return [pref, ...list.filter((u) => u !== pref)];
  return list;
}

export function sanitizeAdminKey(raw: string, label = "admin key"): string {
  const cleaned = raw
    .replace(/^\uFEFF/, "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, "")
    .replace(/^["']|["']$/g, "");
  if (!cleaned) throw new Error(`${label} vazia`);
  if (/[^\x21-\x7E]/.test(cleaned)) {
    throw new Error(`${label} contém caracteres inválidos (use apenas ASCII imprimível)`);
  }
  return cleaned;
}

const PANEL_LABEL: Record<YaarsaPanel, string> = { v455: "4.5.5", v457: "4.5.7", v46: "4.6", batroox: "BATROOX" };

function yaarsaAdminKey(panel: YaarsaPanel): string {
  const cfg = PANEL_CONFIG[panel];
  const override = effective(panel).adminKey;
  let raw = override || process.env[cfg.keyEnv];

  // Painéis que compartilham a MESMA máquina compartilham a admin key. Sem
  // isso, a 4.5.5 (que hoje aponta para a VPS da 4.5.7) falhava em tudo com
  // "nenhuma admin key configurada".
  if (!raw) {
    const myUrl = panelBaseUrl(panel);
    for (const other of ALL_PANELS) {
      if (other === panel) continue;
      if (panelBaseUrl(other) !== myUrl) continue;
      const otherKey = effective(other).adminKey || process.env[PANEL_CONFIG[other].keyEnv];
      if (otherKey) {
        raw = otherKey;
        break;
      }
    }
  }

  if (!raw) {
    throw new Error(
      `Nenhuma admin key configurada para o painel ${PANEL_LABEL[panel]}. Preencha o endereço e a admin key no formulário abaixo e clique em "Verificação completa" ou "Salvar e usar".`,
    );
  }
  return sanitizeAdminKey(raw, override ? `admin key do painel ${PANEL_LABEL[panel]}` : cfg.keyEnv);
}



function encKey(): Buffer {
  const raw = process.env.LICENSE_ENC_KEY;
  if (!raw) throw new Error("LICENSE_ENC_KEY not set");
  const buf = Buffer.from(raw, "utf8");
  if (buf.length >= 32) return buf.subarray(0, 32);
  const padded = Buffer.alloc(32);
  buf.copy(padded);
  return padded;
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encKey(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ct]).toString("base64");
}

export function decrypt(stored: string): string {
  const buf = Buffer.from(stored, "base64");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const ct = buf.subarray(28);
  const d = createDecipheriv("aes-256-gcm", encKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
}

// Yaarsa PHP requires: 1 upper, 1 special, 8..16 chars
export function generateCredentials() {
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const specials = "@#$%!*";
  const rand = (s: string, n: number) =>
    Array.from({ length: n }, () => s[Math.floor(Math.random() * s.length)]).join("");

  const username = rand(lower, 5);
  const email = `${username}${Math.floor(Math.random() * 100000)}@gmail.com`;
  const raw = (rand(lower, 4) + rand(upper, 3) + rand(digits, 3) + rand(specials, 2))
    .split("")
    .sort(() => Math.random() - 0.5)
    .join("");
  return { username, email, password: raw };
}

export function deriveCredentials(seed: string) {
  const h = createHash("sha256").update(seed).digest();
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const specials = "@#$%!*";
  const pick = (alpha: string, i: number) => alpha[h[i] % alpha.length];

  const uname = [0, 1, 2, 3, 4].map((i) => pick(lower, i)).join("");
  const suffix = ((h[5] << 16) + (h[18] << 8) + h[19]) % 100000;
  const email = `${uname}${suffix}@gmail.com`;
  const pw = [
    pick(lower, 6),
    pick(lower, 7),
    pick(lower, 8),
    pick(lower, 9),
    pick(upper, 10),
    pick(upper, 11),
    pick(upper, 12),
    pick(digits, 13),
    pick(digits, 14),
    pick(digits, 15),
    pick(specials, 16),
    pick(specials, 17),
  ];
  for (let i = pw.length - 1; i > 0; i--) {
    const j = h[18 + (i % 14)] % (i + 1);
    [pw[i], pw[j]] = [pw[j], pw[i]];
  }
  return { username: uname, email, password: pw.join("") };
}

export function planToSubtype(planSlug: string): string {
  if (planSlug === "login-7d") return "7 Days";
  if (planSlug === "login-30d" || planSlug === "kraken-monthly") return "1 Month";
  if (planSlug === "login-lifetime" || planSlug === "kraken-lifetime") return "12 Month";
  return "1 Month";
}

/** Data (YYYY-MM-DD) no fuso de São Paulo, deslocada em `days`. */
export function spYmd(days = 0, from = new Date()): string {
  const d = new Date(from.getTime() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** Próximo dia 20 (estritamente depois de hoje, no fuso de São Paulo). */
export function nextDay20Sp(from = new Date()): string {
  const [y, m, d] = spYmd(0, from).split("-").map(Number) as [number, number, number];
  const t = d < 20 ? new Date(Date.UTC(y, m - 1, 20)) : new Date(Date.UTC(y, m, 20));
  return t.toISOString().slice(0, 10);
}

export function expireDateFor(planSlug: string): string {
  // Mesma regra do reparo/sincronização (panelExpireDateFor), no fuso de São Paulo.
  if (planSlug === "trial") return spYmd(2);
  if (planSlug === "login-7d") return spYmd(8);
  if (planSlug === "login-30d" || planSlug === "kraken-monthly") return spYmd(31);
  if (planSlug === "login-lifetime" || planSlug === "kraken-lifetime") return nextDay20Sp();
  return spYmd(31);
}

export function expireDateForLegacy(planSlug: string): string {
  // BMob invalida logins na virada da meia-noite, então damos 1 dia de buffer
  // no Yaarsa. O corte real acontece pelo cron /api/public/hooks/expire-licenses,
  // que remove a conta assim que o expires_at persistido no banco é atingido.
  const d = new Date();
  if (planSlug === "login-7d") d.setDate(d.getDate() + 8);
  else if (planSlug === "login-30d" || planSlug === "kraken-monthly") d.setDate(d.getDate() + 31);
  else if (planSlug === "login-lifetime" || planSlug === "kraken-lifetime") d.setFullYear(d.getFullYear() + 20);
  // Trial: 1 dia no painel só como margem da meia-noite; o corte real de 3h30
  // é feito pelo cron expire-licenses com base no expires_at do banco.
  else if (planSlug === "trial") d.setDate(d.getDate() + 1);
  else d.setDate(d.getDate() + 31);
  return d.toISOString().slice(0, 10);
}

type YaarsaResponse = { Success?: string; Fail?: string; action?: string; statusCode?: number; attempt?: number; error?: string; code?: string };

const PANEL_SUCCESS_RE = /^(?:subscription|account|user|client|password)?\s*(?:updated|created|added|changed|renewed|extended|removed|deleted|success(?:ful(?:ly)?)?)\b/i;

/**
 * Alguns painéis devolvem confirmações no campo `Fail` e ainda envolvem a
 * mensagem em aspas, por exemplo: {"Fail":"\"subscription Updated.\""}.
 * Centralizamos a leitura para todas as ações tratarem essa resposta como
 * sucesso, sem repetir chamadas ou mostrar um erro falso ao cliente.
 */
export function looksLikePanelSuccess(value: unknown): boolean {
  if (typeof value !== "string") return false;
  let text = value.trim();
  for (let i = 0; i < 2; i++) {
    try {
      const decoded: unknown = JSON.parse(text);
      if (typeof decoded !== "string") break;
      text = decoded.trim();
    } catch {
      break;
    }
  }
  text = text.replace(/^[\s"']+|[\s"']+$/g, "").trim();
  return PANEL_SUCCESS_RE.test(text);
}

function friendlyYaarsaFail(message: string, statusCode?: number): string {
  const m = message.trim();
  if (/please check admin key|admin key/i.test(m))
    return "Chave administrativa do painel foi rejeitada. Avise o suporte para revalidar as credenciais.";
  if (/already.*use|already.*exist|email.*use|1004|existe/i.test(m))
    return "Este usuário/e-mail já existe no painel. Se você já tem uma conta lá, use a opção de cliente antigo no painel.";
  if (/maximum allowed accounts reached|allowed accounts|limite.*100|100.*accounts/i.test(m))
    return "O painel atingiu o limite de 100 contas para esta chave. Contate o suporte para liberar espaço.";
  if (/cant find|not found|1005|não encontrado/i.test(m))
    return "Usuário não encontrado neste painel.";
  if (/date not accepted|1006|expired|expira|accepted/i.test(m))
    return "Data de expiração recusada pelo painel (pode estar fora do range permitido). Tente novamente.";
  if (/array offset on null|undefined offset|trying to access|warning:|notice:/i.test(m))
    return "O painel devolveu uma resposta inválida (erro interno PHP). Tente novamente.";
  if (statusCode === 403 || /HTTP 403/i.test(m))
    return "O painel bloqueou temporariamente esta requisição (403). Tentando rota alternativa — se persistir, avise o suporte.";
  if (statusCode === 404 || /devolveu HTML|não encontrado/i.test(m))
    return "O painel devolveu uma página inválida ou não encontrada (404). Provavelmente o endereço ou a rota proxy está incorreta.";
  if (statusCode === 502 || statusCode === 503 || statusCode === 504 || /falha de rede|gateway|timeout/i.test(m))
    return "Falha de rede ou timeout ao contatar o servidor de autenticação. Verifique se o servidor está online ou tente novamente.";
  if (/Nenhum painel respondeu/i.test(m))
    return "O servidor de licenças não está respondendo no momento. Sua solicitação foi recebida e será processada automaticamente em alguns instantes. Caso o problema persista, tente novamente ou contate o suporte.";
  return m;
}

/**
 * O painel BTmob guarda o usuário numa coluna de 8 caracteres. Nomes maiores
 * fazem a criação falhar com "Data too long for column 'usrname'" — a conta
 * nunca aparece no painel. Normalizamos antes de enviar.
 */
export const YAARSA_USERNAME_MAX = 8;

export function sanitizePanelUsername(raw: string): string {
  const cleaned = (raw || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const base = cleaned || "user";
  return base.slice(0, YAARSA_USERNAME_MAX);
}

export async function yaarsaCreateAccount(input: {
  username: string;
  email: string;
  password: string;
  planSlug: string;
  totalPaid: number;
  additionalInfo?: string;
  panel?: YaarsaPanel;
  /** Data real da licença (YYYY-MM-DD). Sem ela caímos na data padrão do plano. */
  expireDate?: string;
}): Promise<YaarsaResponse> {
  const panel = input.panel ?? "v457";
  await refreshPanelOverrides();
  const fields = {
    action: "add",
    username: sanitizePanelUsername(input.username),
    email: input.email,
    password: input.password,
    adminkey: yaarsaAdminKey(panel),
    subtype: planToSubtype(input.planSlug),
    total_paid: String(input.totalPaid),
    additional_info: input.additionalInfo || `shadow-${input.planSlug}`,
    expire_date: input.expireDate || expireDateFor(input.planSlug),
  };
  const first = await yaarsaPost(fields, panel);
  // Alguns painéis só aceitam "1 Month" na coluna subtype e recusam "7 Days"/
  // "12 Month" com "Data truncated for column 'subtype'". A validade real vem
  // de expire_date, então repetimos com o tipo aceito em todos os painéis.
  if (fields.subtype !== "1 Month" && isSubtypeRejected(first.Fail)) {
    return yaarsaPost({ ...fields, subtype: "1 Month" }, panel);
  }
  return first;
}

export function isSubtypeRejected(fail?: string | null): boolean {
  return /truncated for column\s*'?subtype/i.test(String(fail ?? ""));
}

export async function yaarsaRemoveAccount(
  email: string,
  panel: YaarsaPanel = "v457",
): Promise<YaarsaResponse> {
  await refreshPanelOverrides();
  return yaarsaPost({ action: "remove", email, adminkey: yaarsaAdminKey(panel) }, panel);
}

/**
 * Ajusta a validade no painel — e REATIVA a conta se ela estiver vencida ou
 * "removida".
 *
 * Regras do painel (createacc.php real):
 * - `remove` não apaga: marca subtype='new' e Expire=hoje (conta vencida).
 * - `cexpire` só troca a data; NÃO tira o subtype 'new' — a conta continua
 *   escondida no painel e o BTmob responde "Your subscription has expired"
 *   mesmo com data futura.
 * - `add` num e-mail existente e VENCIDO grava Expire + subtype e responde
 *   "subscription Updated." (não mexe na senha). Num e-mail com data FUTURA
 *   responde "already in use and active" — mesmo que o subtype seja 'new'.
 *
 * Por isso, quando o painel diz "already in use and active" não dá para saber
 * se a conta está ativa de verdade ou presa como 'new' com data futura (era o
 * que acontecia depois de um "remove" seguido de "cexpire"). A única forma
 * garantida é renovar o status: `remove` (vence hoje) e, na sequência, `add`
 * (reativa com subtype válido + data certa). A senha não é tocada.
 */
export async function yaarsaExtend(
  email: string,
  newExpireDate: string,
  panel: YaarsaPanel = "v457",
): Promise<YaarsaResponse> {
  await refreshPanelOverrides();
  const adminkey = yaarsaAdminKey(panel);
  return extendWithPost((f) => yaarsaPost(f, panel), email, newExpireDate, adminkey);
}

const panelText = (r: any) => String(r?.Success ?? r?.Fail ?? "").replace(/["']/g, "").trim();

/** Núcleo do `yaarsaExtend`, separado para ser testado contra um painel simulado. */
export async function extendWithPost(
  post: (fields: Record<string, string>) => Promise<YaarsaResponse>,
  email: string,
  newExpireDate: string,
  adminkey: string,
  opts?: { sleep?: (ms: number) => Promise<void> },
): Promise<YaarsaResponse> {
  const sleep = opts?.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const cexpire = () => post({ action: "cexpire", email, expire_date: newExpireDate, adminkey });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newExpireDate) || newExpireDate <= spYmd(0)) return cexpire();

  // Mesmo subtype das contas criadas pelo painel ("12 Month"); alguns painéis
  // só aceitam "1 Month" nessa coluna.
  const revive = async (): Promise<YaarsaResponse> => {
    const base = { action: "add", email, username: "", password: "", adminkey, total_paid: "0", additional_info: "shadow-renew", expire_date: newExpireDate };
    const r = await post({ ...base, subtype: "12 Month" });
    return isSubtypeRejected(r.Fail) ? post({ ...base, subtype: "1 Month" }) : r;
  };

  let first: YaarsaResponse;
  try {
    first = await revive();
  } catch {
    return cexpire();
  }
  if (/subscription\s*updated/i.test(panelText(first))) {
    return { Success: "Expire Date updated successfully! (assinatura reativada)" } as YaarsaResponse;
  }
  if (/account created/i.test(panelText(first))) {
    console.warn("[yaarsaExtend] add criou conta inesperadamente");
    return cexpire();
  }
  if (!/already in use and active/i.test(panelText(first))) return cexpire();

  // Conta com data futura: renova o status (remove → add) para garantir que
  // não está presa como 'new'.
  let rm: YaarsaResponse;
  try {
    rm = await post({ action: "remove", email, adminkey });
  } catch {
    return cexpire();
  }
  if (!looksLikeRemoveConfirmed(panelText(rm))) return cexpire();

  let last: YaarsaResponse = { Fail: "sem resposta" };
  for (let i = 0; i < 4; i++) {
    try {
      last = await revive();
      if (/subscription\s*updated/i.test(panelText(last))) {
        return { Success: "Expire Date updated successfully! (status renovado)" } as YaarsaResponse;
      }
    } catch (e: any) {
      last = { Fail: String(e?.message ?? e) };
    }
    await sleep(600 * (i + 1));
  }
  return {
    Fail: `O painel venceu a conta para renovar o status, mas não reativou (${panelText(last).slice(0, 80)}). Clique em Reparar acesso de novo.`,
  } as YaarsaResponse;
}

/** Painel cujo endereço atual é este IP/host (o que o cliente digita no BTmob). */
export function panelForHost(host: string | null | undefined): YaarsaPanel | null {
  const h = String(host ?? "").trim().toLowerCase();
  if (!h) return null;
  // Painéis com VPS própria primeiro: a 4.5.5 sem VPS cai no mesmo host da 4.5.7.
  const ordered = [...ALL_PANELS].sort((a, b) => Number(hasPanelServer(b)) - Number(hasPanelServer(a)));
  for (const p of ordered) {
    try {
      if (isPanelUsable(p) && panelServerHost(p).toLowerCase() === h) return p;
    } catch { /* painel sem configuração */ }
  }
  return null;
}

/** Troca a senha (ação `update`). Sucesso real: "Password updated successfully!". */
export async function yaarsaUpdatePassword(
  email: string,
  password: string,
  panel: YaarsaPanel = "v457",
): Promise<YaarsaResponse> {
  await refreshPanelOverrides();
  return yaarsaPost({ action: "update", email, password, adminkey: yaarsaAdminKey(panel) }, panel);
}

/** Libera o aparelho preso na conta (ação `resetid`, zera o hwid). */
export async function yaarsaResetDevice(email: string, panel: YaarsaPanel = "v457"): Promise<YaarsaResponse> {
  await refreshPanelOverrides();
  return yaarsaPost({ action: "resetid", email, adminkey: yaarsaAdminKey(panel) }, panel);
}

/** Regra de senha do painel: 8–16 caracteres, 1 maiúscula e 1 caractere especial. */
export function isPanelPasswordValid(pw: string): boolean {
  return pw.length >= 8 && pw.length <= 16 && /[A-Z]/.test(pw) && /[^a-zA-Z0-9]/.test(pw);
}

// Reaplica/troca a senha da conta no painel.
// Verificado no painel real: a ação primária é `update`.
// Tentamos `update` primeiro, depois fallbacks.
//
// `expireDate` (YYYY-MM-DD) é usado APENAS no fallback `add` (quando a conta
// sumiu do painel e precisa ser recriada). Antes usávamos "ontem" aqui, o que
// recriava a conta já vencida e derrubava o login do cliente logo depois de
// trocar a senha. Agora o padrão é a data real da licença (ou +31 dias).
export async function yaarsaSetPassword(
  email: string,
  password: string,
  panel: YaarsaPanel = "v457",
  username?: string,
  expireDate?: string | null,
): Promise<YaarsaResponse & { action?: string }> {
  await refreshPanelOverrides();
  const fallbackExpire = (() => {
    // Aceita "AAAA-MM-DD" já calculado ou um expires_at completo (+1 dia de folga
    // da meia-noite). Nunca mandamos a data de hoje: o painel cortaria o login.
    if (expireDate && /^\d{4}-\d{2}-\d{2}$/.test(expireDate) && expireDate > new Date().toISOString().slice(0, 10)) return expireDate;
    const d = expireDate ? new Date(new Date(expireDate).getTime() + 86400000) : null;
    if (d && Number.isFinite(d.getTime()) && d.getTime() > Date.now() + 86400000) return d.toISOString().slice(0, 10);
    const n = new Date();
    n.setDate(n.getDate() + 31);
    return n.toISOString().slice(0, 10);
  })();
  const candidates = ["update", "cpassword", "cpass", "changepassword", "add"];
  let last: YaarsaResponse = { Fail: "Painel não aceitou nenhuma ação de troca de senha" };
  for (const action of candidates) {
    const fields: Record<string, string> = {
      action,
      email,
      password,
      adminkey: yaarsaAdminKey(panel),
    };
    if (username) fields.username = username;
    // Sem expire_date, algumas ações do painel gravam a validade como hoje.
    fields.expire_date = fallbackExpire;

    if (action === "add") {
      fields.subtype = "1 Month";
      fields.expire_date = fallbackExpire;
    }

    let r: YaarsaResponse;
    try {
      r = await yaarsaPost(fields, panel);
    } catch (e: any) {
      last = { Fail: String(e?.message ?? "falha de rede com o painel") };
      continue;
    }
    if (r.Success) {
      // "subscription Updated" confirma apenas dados da assinatura. Em uma
      // troca de senha, essa mensagem não comprova que a credencial mudou.
      if (/subscription\s+updated/i.test(String(r.Success).replace(/["']/g, ""))) {
        // Conferimos a senha direto no painel: se já bate, encerramos aqui
        // em vez de tentar mais 4 ações (era isso que estourava o tempo).
        try {
          const check = await yaarsaVerifyCredentials(email, password, panel);
          if (check.available && check.verified) return { Success: "password verified", action };
        } catch { /* segue para a próxima ação */ }
        last = { Fail: "O painel atualizou a assinatura, mas não confirmou a senha", action };
        continue;
      }
      return { ...r, action };
    }

    // `add` + "já existe" confirma somente a presença da conta; nunca prova
    // que a senha foi trocada. O chamador deve receber falha, não sucesso falso.

    last = r;
    const fail = String(r.Fail ?? "");
    // Ação inexistente no painel OU erro interno do PHP quando a ação não
    // sabe lidar com o registro ("Trying to access array offset on null").
    // Nesses casos não desistimos: tentamos a próxima variação conhecida.
    const keepTrying =
      /1001|ação inválida|invalid action|resposta inesperada/i.test(fail) ||
      /array offset|undefined (index|offset|array key)|internal server error|<br\s*\/?>/i.test(fail) ||
      /1005|not found|não encontrado|no such/i.test(fail) ||
      /timeout|aborted|network|fetch failed/i.test(fail);
    if (!keepTrying) return { ...r, action };
  }
  return last;
}

/** O painel não conhece (ou não conseguiu ler) esta conta. */
export function looksLikeMissingAccount(fail?: string | null): boolean {
  return /1005|not found|não encontrado|no such|array offset on null/i.test(String(fail ?? ""));
}



/**
 * LEITURA (best-effort) do cadastro no painel, sem alterar nada.
 *
 * O painel Yaarsa não documenta uma ação de consulta; tentamos as variações
 * conhecidas e extraímos a data de expiração / senha do corpo devolvido.
 * Quando nenhuma ação de leitura existe no painel, devolvemos `known: false`
 * e quem chamou segue com o comportamento antigo (nunca falha por isso).
 */
// Este painel (proxy.php) não implementa ação de leitura: qualquer action
// desconhecida devolve corpo vazio. Depois de descobrir isso uma vez, não
// insistimos — era o que deixava o "Sincronizar com painel" lento e sem
// resposta (5 actions × 2 endpoints por clique).
const readUnsupported: Record<YaarsaPanel, boolean> = { v455: false, v457: false, v46: false, batroox: false };

export async function yaarsaReadAccount(
  email: string,
  panel: YaarsaPanel = "v457",
): Promise<{ known: boolean; expireDate: string | null; password: string | null; raw: string | null }> {
  await refreshPanelOverrides();
  if (readUnsupported[panel]) return { known: false, expireDate: null, password: null, raw: null };
  for (const action of ["cinfo", "info", "userinfo", "getuser", "cuser"]) {
    let r: YaarsaResponse;
    try {
      r = await yaarsaPost({ action, email, adminkey: yaarsaAdminKey(panel) }, panel);
    } catch {
      continue;
    }
    if (!r.Success) continue;
    const raw = String(r.Success);
    const dateMatch = raw.match(/\d{4}-\d{2}-\d{2}/);
    const pwdMatch = raw.match(/"?password"?\s*[:=]\s*"?([^",}\s]+)/i);
    if (dateMatch || pwdMatch) {
      return {
        known: true,
        expireDate: dateMatch ? dateMatch[0]! : null,
        password: pwdMatch ? pwdMatch[1]! : null,
        raw: raw.slice(0, 300),
      };
    }
  }
  // NÃO marca o painel inteiro como read-unsupported só porque esta leitura não
  // deu resultado: pode ser conta inexistente, erro transitório ou formato de
  // resposta diferente. Marcar aqui envenenava o painel (via readUnsupported),
  // fazendo TODA leitura seguinte devolver known:false na hora — por isso a
  // verificação dava "conta não encontrada" para todo mundo. O readUnsupported
  // continua respeitado quando vem da configuração (refreshPanelOverrides).
  return { known: false, expireDate: null, password: null, raw: null };
}

/**
 * Confirma credenciais legadas sem alterar a conta remota.
 * Alguns painéis antigos não oferecem leitura da senha; nesses casos o fluxo
 * deve parar e ser encaminhado à equipe, nunca presumir que a senha é válida.
 */
export async function yaarsaVerifyCredentials(
  email: string,
  password: string,
  panel: YaarsaPanel = "v457",
): Promise<{ verified: boolean; available: boolean }> {
  const account = await yaarsaReadAccount(email, panel);
  if (!account.known || account.password === null) {
    return { verified: false, available: false };
  }
  const expected = createHash("sha256").update(account.password).digest();
  const supplied = createHash("sha256").update(password).digest();
  return { verified: timingSafeEqual(expected, supplied), available: true };
}

/**
 * Presença da conta no painel, SEM lançar erro.
 * `found` / `missing` são respostas conclusivas; `unknown` é painel fora do ar.
 */
export async function yaarsaProbeAccount(
  email: string,
  panel: YaarsaPanel = "v457",
): Promise<{ state: "found" | "missing" | "unknown"; detail: string }> {
  try {
    const r = await yaarsaLookupEmail(email, panel);
    return { state: r.found ? "found" : "missing", detail: String(r.raw?.Fail ?? r.raw?.Success ?? "") };
  } catch (e) {
    return { state: "unknown", detail: String((e as Error)?.message || e) };
  }
}



// Look up an email in a given panel WITHOUT touching the account.
// The panel validates the email before the date, so we send a deliberately
// invalid expire_date: an unknown email answers "cant find this email" (1005)
// and an existing email answers with a date error (1006) — never mutating it.
//
// Semantics are strict on purpose: anything that is not one of those two
// answers (network failure, HTTP error, adminkey problem, HTML page, ...)
// is treated as UNKNOWN and throws, so callers never mark a brand-new
// customer as "legacy" just because the panel hiccuped.
export type YaarsaLookup = { found: boolean; panel: YaarsaPanel; raw: YaarsaResponse };

const NOT_FOUND_RE = /1005|not.?found|não\s*encontrado|nao\s*encontrado|cant.?find/i;
// "Date not accepted or expired." / 1006 → o email EXISTE (o painel só chegou
// a validar a data porque encontrou a conta).
const EXISTS_RE =
  /1006|date\s*not\s*accepted|not\s*accepted|expired|expira|expire.?date|invalid.?date|data\s*de\s*expira/i;

export async function yaarsaLookupEmail(email: string, panel: YaarsaPanel): Promise<YaarsaLookup> {
  await refreshPanelOverrides();
  const r = await yaarsaPost(
    { action: "cexpire", email, expire_date: "invalid-probe", adminkey: yaarsaAdminKey(panel) },
    panel,
  );
  if (r.Success) return { found: true, panel, raw: r };
  const fail = String(r.Fail || "");
  if (NOT_FOUND_RE.test(fail)) return { found: false, panel, raw: r };
  if (EXISTS_RE.test(fail)) {
    // Alguns painéis (ex.: 4.5.5) conferem a DATA antes do e-mail e respondem
    // "Date not accepted" até para e-mail que não existe. Nesse painel a
    // consulta não prova nada: devolvemos "desconhecido" em vez de "existe".
    if (await panelChecksDateFirst(panel)) {
      throw new Error(`lookup_unknown[${panel}]: painel confere a data antes do e-mail`);
    }
    return { found: true, panel, raw: r };
  }
  throw new Error(`lookup_unknown[${panel}]: ${fail || "sem resposta"}`);
}

// Calibração (1x por painel por instância): consulta um e-mail que com certeza
// não existe. Se o painel disser "Date not accepted", a consulta é inútil ali.
const dateFirstCache: Partial<Record<YaarsaPanel, boolean>> = {};
async function panelChecksDateFirst(panel: YaarsaPanel): Promise<boolean> {
  if (dateFirstCache[panel] !== undefined) return dateFirstCache[panel]!;
  try {
    const fake = `naoexiste-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}@shadow-probe.invalid`;
    const r = await yaarsaPost(
      { action: "cexpire", email: fake, expire_date: "invalid-probe", adminkey: yaarsaAdminKey(panel) },
      panel,
    );
    const txt = String(r.Fail ?? r.Success ?? "");
    if (NOT_FOUND_RE.test(txt)) dateFirstCache[panel] = false;
    else if (EXISTS_RE.test(txt) || r.Success) dateFirstCache[panel] = true;
    else return true; // resposta estranha: não confia, mas tenta calibrar de novo depois
  } catch {
    return true;
  }
  return dateFirstCache[panel]!;
}

/** Resposta do painel que confirma explicitamente a remoção ("Client removed successfully!"). */
export function looksLikeRemoveConfirmed(value: unknown): boolean {
  const t = String(value ?? "").replace(/["']/g, "");
  return /client\s+removed\s+successfully|removed\s+successfully|deleted\s+successfully/i.test(t);
}

/** Resposta do painel que confirma que uma conta NOVA foi criada ("Account created successfully!"). */
export function looksLikeAccountCreated(value: unknown): boolean {
  const t = String(value ?? "").replace(/["']/g, "");
  return /account\s+created\s+successfully|created\s+successfully/i.test(t);
}

// Search across all panels — returns the first panel that reports found.
// `details[].error` marks panels whose answer was inconclusive.
export async function yaarsaLookupEmailAllPanels(
  email: string,
): Promise<{
  found: boolean;
  panel: YaarsaPanel | null;
  conclusive: boolean;
  details: Array<{ panel: YaarsaPanel; found: boolean; error?: string }>;
}> {
  const details: Array<{ panel: YaarsaPanel; found: boolean; error?: string }> = [];
  for (const p of ALL_PANELS) {
    // Sem VPS própria, a 4.5.5 aponta para o mesmo painel da 4.5.7 — evita
    // consultar o mesmo servidor duas vezes.
    if (p === "v455" && !hasPanelServer("v455")) continue;
    try {
      const r = await yaarsaLookupEmail(email, p);
      details.push({ panel: p, found: r.found });
    } catch (e) {
      details.push({ panel: p, found: false, error: String((e as Error)?.message || e) });
    }
  }
  const firstFound = details.find((d) => d.found)?.panel ?? null;
  // Conclusive only when every panel gave a clear yes/no, or at least one said yes.
  const conclusive = !!firstFound || details.every((d) => !d.error);
  return { found: !!firstFound, panel: firstFound, conclusive, details };
}

// ---------------- Shared HTTP plumbing (per-panel cookie jar) ----------------
const sessionCookies: Record<YaarsaPanel, string> = { v455: "", v457: "", v46: "", batroox: "" };
const warmedUp: Record<YaarsaPanel, boolean> = { v455: false, v457: false, v46: false, batroox: false };

function browserHeaders(url: string, panel: YaarsaPanel, extra: Record<string, string> = {}) {
  const h: Record<string, string> = {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
    "Cache-Control": "no-cache",
    Pragma: "no-cache",
    Referer: `${new URL(url).origin}/`,
    Origin: new URL(url).origin,
    ...extra,
  };
  if (sessionCookies[panel]) h.Cookie = sessionCookies[panel];
  return h;
}

function captureCookies(res: Response, panel: YaarsaPanel) {
  const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
  const list =
    typeof anyHeaders.getSetCookie === "function"
      ? anyHeaders.getSetCookie()
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie") as string]
        : [];
  if (!list.length) return;
  const parts: string[] = [];
  for (const c of list) {
    const first = c.split(";")[0];
    if (first) parts.push(first.trim());
  }
  if (parts.length) sessionCookies[panel] = parts.join("; ");
}

/**
 * O painel Yaarsa às vezes fica pendurado sem responder. Sem limite de tempo o
 * botão do cliente ficava "carregando" até o worker morrer. Cortamos a espera
 * para o retry acontecer rápido.
 */
const YAARSA_TIMEOUT_MS = 12000;
const WARMUP_TIMEOUT_MS = 6000;

async function warmup(url: string, panel: YaarsaPanel) {
  if (warmedUp[panel]) return;
  try {
    const origin = new URL(url).origin;
    const res = await fetch(`${origin}/`, {
      method: "GET",
      headers: browserHeaders(url, panel),
      signal: AbortSignal.timeout(WARMUP_TIMEOUT_MS),
    });
    captureCookies(res, panel);
  } catch {
    /* best-effort */
  }
  warmedUp[panel] = true;
}


/**
 * Disjuntor de painel: quando um painel realmente para de responder, ele fica
 * marcado como "fora do ar" por pouco tempo.
 *
 * IMPORTANTE: um 404 NÃO derruba mais o painel. Nós sondamos vários caminhos
 * no mesmo servidor (`proxy.php`, `private/createacc.php`, …) e os que não
 * existem devolvem 404 — era isso que marcava o painel como quebrado logo
 * depois do primeiro clique e fazia os botões do cliente pararem de funcionar
 * até o cache do worker expirar. Também exigimos duas falhas seguidas.
 */
const panelOutage: Partial<Record<YaarsaPanel, number>> = {};
const panelFailStreak: Partial<Record<YaarsaPanel, number>> = {};
const PANEL_OUTAGE_MS = 60 * 1000;
const PANEL_FAILS_TO_TRIP = 2;

export function markPanelUnhealthy(panel: YaarsaPanel) {
  const streak = (panelFailStreak[panel] ?? 0) + 1;
  panelFailStreak[panel] = streak;
  if (streak >= PANEL_FAILS_TO_TRIP) panelOutage[panel] = Date.now() + PANEL_OUTAGE_MS;
}

export function markPanelHealthy(panel: YaarsaPanel) {
  panelFailStreak[panel] = 0;
  delete panelOutage[panel];
}

export function isPanelHealthy(panel: YaarsaPanel): boolean {
  const until = panelOutage[panel];
  if (!until) return true;
  if (Date.now() > until) {
    delete panelOutage[panel];
    panelFailStreak[panel] = 0;
    return true;
  }
  return false;
}


async function persistLog(entry: {
  action?: string;
  endpoint_kind?: string;
  url?: string;
  attempt?: number;
  http_status?: number;
  latency_ms?: number;
  outcome: string;
  payload?: Record<string, unknown>;
  response_body?: string;
  error?: string;
  context?: Record<string, unknown>;
  panel?: YaarsaPanel;
}) {
  if (entry.panel) {
    if (entry.outcome === "success" || entry.outcome === "yaarsa_fail" || entry.outcome === "lookup_miss") {
      if (entry.outcome === "success") markPanelHealthy(entry.panel);
      // O caminho respondeu como painel (sucesso ou recusa com JSON): é o certo.
      if (entry.url && (entry.http_status ?? 200) < 400) rememberWorkingEndpoint(entry.panel, entry.url);
    }
    else if (
      entry.outcome === "network_error" ||
      // 404 = caminho inexistente na sondagem de endpoints, não servidor fora.
      (entry.outcome === "http_error" && (entry.http_status ?? 0) >= 500)
    ) {
      markPanelUnhealthy(entry.panel);

    }
  }
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    await supabaseAdmin.from("integration_logs").insert({
      source: entry.panel ? `yaarsa-${entry.panel}` : "yaarsa",
      action: entry.action ?? null,
      endpoint_kind: entry.endpoint_kind ?? null,
      url: entry.url ?? null,
      attempt: entry.attempt ?? null,
      http_status: entry.http_status ?? null,
      latency_ms: entry.latency_ms ?? null,
      outcome: entry.outcome,
      payload: (entry.payload ?? null) as any,
      response_body: entry.response_body ? entry.response_body.slice(0, 4000) : null,
      error: entry.error ?? null,
      context: (entry.context ?? null) as any,
    });
  } catch (e) {
    console.warn("[yaarsa] persistLog failed", e);
  }
}

async function yaarsaPost(
  fields: Record<string, string>,
  panel: YaarsaPanel,
): Promise<YaarsaResponse> {
  const payload: Record<string, string> = { ...fields };
  delete (payload as any).admin_key;
  const body = JSON.stringify(payload);

  const maskKey = (k: string) =>
    k.length <= 4
      ? "*".repeat(k.length)
      : `${k.slice(0, 2)}${"*".repeat(k.length - 4)}${k.slice(-2)}`;
  const debugPayload: Record<string, string> = { ...payload };
  if (debugPayload.adminkey)
    debugPayload.adminkey = `${maskKey(debugPayload.adminkey)} (len=${payload.adminkey.length})`;
  if (debugPayload.password) debugPayload.password = `***(len=${payload.password.length})`;

  const action = payload.action || "unknown";
  const proxyUrl = (process.env.YAARSA_PROXY_URL || "").trim();
  const directEndpoints = yaarsaEndpoints(panel);
  
  // Dynamic endpoint discovery: check if current runtime host should be prioritized
  // for direct communication to avoid proxy overhead.
  const endpoints = Array.from(
    new Set(proxyUrl && panel === "v457" ? [proxyUrl, ...directEndpoints] : directEndpoints),
  );
  const map: Record<string, string> = {
    "1001": "ação inválida",
    "1002": "campos obrigatórios ausentes",
    "1003": "adminkey inválida ou requisição rejeitada pelo servidor",
    "1004": "usuário/email já existe",
    "1005": "usuário não encontrado",
    "1006": "data de expiração inválida",
  };

  let lastFail: YaarsaResponse = { Fail: "Nenhum painel respondeu à requisição" };
  let lastNetworkErr: unknown = null;

  const kindOf = (u: string): "PROXY" | "DIRECT" =>
    proxyUrl && u === proxyUrl ? "PROXY" : "DIRECT";
  const routingSummary = endpoints.map((u) => `${kindOf(u)}(${u})`).join(" → ");
  console.log(`[yaarsa:${panel}] ROUTING: ${routingSummary}`);

  for (const url of endpoints) {
    const kind = kindOf(url);
      // Retries logic: using a smaller base count for direct attempts
      const MAX_ATTEMPTS = 3;
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        if (attempt > 0) {
          // Backoff curto: 500ms, 1s (evita espera longa demais para o usuário)
          const delay = attempt * 500;
          console.log(`[yaarsa:${panel}] RETRY attempt=${attempt + 1} delay=${delay}ms url=${url}`);
          await new Promise(resolve => setTimeout(resolve, delay));
          
          warmedUp[panel] = false;
          sessionCookies[panel] = "";
          await warmup(url, panel);
        }

      const started = Date.now();
      let text = "";
      let status = 0;
      let responseMeta: { origin: string; headers: Record<string, string> } = {
        origin: "unknown",
        headers: {},
      };
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: browserHeaders(url, panel, { "Content-Type": "application/json" }),
          body,
          signal: AbortSignal.timeout(YAARSA_TIMEOUT_MS),
        });

        captureCookies(res, panel);
        status = res.status;
        text = (await res.text()).trim();
        const latency = Date.now() - started;

        const headerSnapshot: Record<string, string> = {};
        res.headers.forEach((value, key) => {
          headerSnapshot[key.toLowerCase()] = value;
        });
        const originHint =
          headerSnapshot["cf-ray"] || headerSnapshot["cf-cache-status"]
            ? "cloudflare"
            : headerSnapshot["server"] || "unknown";
        responseMeta = { origin: originHint, headers: headerSnapshot };

        console.log(`[yaarsa:${panel}] RESP status=${status} body=${text.slice(0, 300)}`);

        const looksLikeYaarsa = /error\s*code\s*:?\s*\d+|"?Success"?|"?Fail"?/i.test(text);
        if ((!res.ok || !text) && !looksLikeYaarsa) {
          if (res.status === 403 && attempt === 0) {
            await persistLog({
              panel,
              action,
              endpoint_kind: kind,
              url,
              attempt: attempt + 1,
              http_status: status,
              latency_ms: latency,
              outcome: "http_error_retry",
              payload: debugPayload,
              response_body: text,
              context: { routing: routingSummary, response: responseMeta },
            });
            continue;
          }
          lastFail = { 
            Fail: friendlyYaarsaFail(`painel[${panel}] (${url}) HTTP ${res.status}`, res.status),
            statusCode: res.status,
            attempt: attempt + 1
          };
          const transientHttp =
            res.status === 408 || res.status === 429 || res.status >= 500;
          await persistLog({
            panel,
            action,
            endpoint_kind: kind,
            url,
            attempt: attempt + 1,
            http_status: status,
            latency_ms: latency,
            outcome: transientHttp && attempt < MAX_ATTEMPTS - 1 ? "http_error_retry" : "http_error",
            payload: debugPayload,
            response_body: text,
            error: lastFail.Fail,
            context: { routing: routingSummary, response: responseMeta },
          });
          // Erros temporários (timeout/sobrecarga do painel) merecem nova tentativa.
          if (transientHttp && attempt < MAX_ATTEMPTS - 1) continue;
          break;

        }
      } catch (err) {
        const latency = Date.now() - started;
        lastNetworkErr = err;
        lastFail = { Fail: friendlyYaarsaFail(`painel[${panel}] (${url}) falha de rede`), attempt: attempt + 1 };
        await persistLog({
          panel,
          action,
          endpoint_kind: kind,
          url,
          attempt: attempt + 1,
          latency_ms: latency,
          outcome: "network_error",
          payload: debugPayload,
          error: String((err as Error)?.message || err),
          context: { routing: routingSummary, response: responseMeta },
        });
        // Timeout/queda de rede é quase sempre temporário: tenta de novo antes de trocar de endpoint.
        if (attempt < MAX_ATTEMPTS - 1) continue;
        break;

      }

      const latency = Date.now() - started;
      // Confirmação em texto puro ou em campo diferente (ex.: {"message":"subscription Updated."}).
      // Antes caía em "resposta inesperada", tentava outros endereços (demora) e mostrava erro.
      {
        let okMsg: string | null = null;
        try {
          const j = JSON.parse(text);
          if (typeof j === "string" && looksLikePanelSuccess(j)) okMsg = j;
          else if (j && typeof j === "object" && !j.Success && !j.Fail) {
            const v = Object.values(j).find((x) => looksLikePanelSuccess(x));
            if (v) okMsg = String(v);
          }
        } catch {
          const plain = text.replace(/<[^>]*>/g, " ").trim();
          if (plain.length < 200 && looksLikePanelSuccess(plain)) okMsg = plain;
        }
        if (okMsg) {
          await persistLog({
            panel, action, endpoint_kind: kind, url, attempt: attempt + 1,
            http_status: status, latency_ms: latency, outcome: "success",
            payload: debugPayload, response_body: text,
            context: { routing: routingSummary, response: responseMeta },
          });
          return { Success: okMsg };
        }
      }
      try {
        const parsed = JSON.parse(text) as YaarsaResponse & Record<string, unknown>;
        // Painéis 4.5.5 / 4.6 devolvem confirmações como "Fail" (ex.: "subscription Updated.").
        if (
          !parsed.Success &&
          parsed.Fail &&
          looksLikePanelSuccess(parsed.Fail)
        ) {
          parsed.Success = String(parsed.Fail);
          delete parsed.Fail;
        }
        if (parsed.Success) {
          await persistLog({
            panel,
            action,
            endpoint_kind: kind,
            url,
            attempt: attempt + 1,
            http_status: status,
            latency_ms: latency,
            outcome: "success",
            payload: debugPayload,
            response_body: text,
            context: { routing: routingSummary, response: responseMeta },
          });
          return { Success: String(parsed.Success) };
        }
        if (parsed.Fail) {
          const friendly = friendlyYaarsaFail(String(parsed.Fail), status);
          // 1005 "not found" during a cexpire is normal for lookup probes — log as informational.
          const isLookupMiss =
            action === "cexpire" &&
            /1005|not.?found|não\s*encontrado|cant.?find/i.test(String(parsed.Fail));
          await persistLog({
            panel,
            action,
            endpoint_kind: kind,
            url,
            attempt: attempt + 1,
            http_status: status,
            latency_ms: latency,
            outcome: isLookupMiss ? "lookup_miss" : "yaarsa_fail",
            payload: debugPayload,
            response_body: text,
            error: isLookupMiss ? (null as unknown as string) : friendly,
            context: { routing: routingSummary, response: responseMeta },
          });
          return { Fail: friendly };
        }

        lastFail = { Fail: `painel[${panel}] resposta inesperada: ${text.slice(0, 160)}` };
        await persistLog({
          panel,
          action,
          endpoint_kind: kind,
          url,
          attempt: attempt + 1,
          http_status: status,
          latency_ms: latency,
          outcome: "unexpected",
          payload: debugPayload,
          response_body: text,
          error: lastFail.Fail,
          context: { routing: routingSummary, response: responseMeta },
        });
        break;
      } catch {
        const codeMatch = text.match(/error\s*code\s*:?\s*(\d+)/i);
        if (codeMatch) {
          const code = codeMatch[1];
          const friendly = `Yaarsa erro ${code}: ${map[code] ?? text.slice(0, 160)}`;
          if (code === "1003" || code === "1001") {
            lastFail = { Fail: friendly };
            await persistLog({
              panel,
              action,
              endpoint_kind: kind,
              url,
              attempt: attempt + 1,
              http_status: status,
              latency_ms: latency,
              outcome: `yaarsa_code_${code}`,
              payload: debugPayload,
              response_body: text,
              error: friendly,
              context: { routing: routingSummary, response: responseMeta },
            });
            // 1001/1003 are authoritative rejects from the panel logic, don't retry.
            return { Fail: friendly };
          }
          await persistLog({
            panel,
            action,
            endpoint_kind: kind,
            url,
            attempt: attempt + 1,
            http_status: status,
            latency_ms: latency,
            outcome: `yaarsa_code_${code}`,
            payload: debugPayload,
            response_body: text,
            error: friendly,
            context: { routing: routingSummary, response: responseMeta },
          });
          return { Fail: friendly };
        }
        if (/<html|<!doctype/i.test(text)) {
          lastFail = { Fail: friendlyYaarsaFail(`painel[${panel}] devolveu HTML (status ${status})`, status), statusCode: status, attempt: attempt + 1 };
          await persistLog({
            panel,
            action,
            endpoint_kind: kind,
            url,
            attempt: attempt + 1,
            http_status: status,
            latency_ms: latency,
            outcome: "html_response",
            payload: debugPayload,
            response_body: text,
            error: lastFail.Fail,
            context: { routing: routingSummary, response: responseMeta },
          });
          break;
        }
        lastFail = { Fail: friendlyYaarsaFail(`Resposta inesperada painel[${panel}]: ${text.slice(0, 200)}`, status), statusCode: status, attempt: attempt + 1 };
        await persistLog({
          panel,
          action,
          endpoint_kind: kind,
          url,
          attempt: attempt + 1,
          http_status: status,
          latency_ms: latency,
          outcome: "unparseable",
          payload: debugPayload,
          response_body: text,
          error: lastFail.Fail,
          context: { routing: routingSummary, response: responseMeta },
        });
        break;
      }
    }
  }

  if (lastNetworkErr && !lastFail.Fail?.includes("erro") && !lastFail.Fail?.includes("HTML")) {
    return { Fail: `${lastFail.Fail} — verifique ${PANEL_CONFIG[panel].baseEnv} (possível erro de proxy/DNS)` };
  }
  return lastFail;
}
