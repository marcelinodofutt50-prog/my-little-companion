import { Link } from "@tanstack/react-router";
import { supportErrorMessage } from "@/lib/support-error";
import { RENEWAL_ACTION } from "@/lib/support-renewal-rules";
import { TRAINING_ACTION } from "@/lib/support-canned";
import { createConversationScope } from "@/lib/conversation-scope";
import { createLatestRequest } from "@/lib/latest-request";
import { createChatOperations, readChatDraft } from "@/lib/chat-operations";
import { ticketOwnershipView } from "@/lib/ticket-ownership";
import { useEffect, useRef, useState, useMemo, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { SecurityPinCard } from "@/components/SecurityPinCard";
import { PriceHintBar } from "@/components/support/PriceHintBar";
import { whatsappGroupWelcome } from "@/lib/shadow-links";
import {
  useThreadSummary,
  SupportSummaryTrigger,
  SupportSummaryBody,
} from "./SupportSummaryPanel";
import { Toolbar, ToolbarGroup, ToolbarLabel, toolbarItem } from "./chat-toolbar";
import { SupportMediaGallery } from "./SupportMediaGallery";
import { SupportAudioMessage, SupportVoiceRecorder } from "./SupportAudio";

import {
  listMessages,
  sendMessage,
  markThreadReadByCustomer,
  markSupportMessagesSeen,
} from "@/lib/support.functions";
import {
  normalizeSupportMessage,
  normalizeSupportMessages,
  SupportMessage,
} from "@/lib/support-message";
import {
  initialHistoryButtonState,
  reduceHistoryButton,
} from "@/lib/support-history";
import {
  Send,
  Paperclip,
  Loader2,
  Clock,
  RotateCw,
  User,
  ShieldCheck,
  Bot,
  ChevronDown,
  AlertCircle,
  Reply,
  X,
  ZoomIn,
  Wand2,
  Undo2,
  FileText,
  Download,
  CheckCheck,
  Check,
  Hash,
  MessageSquarePlus,
  Sparkles,
} from "lucide-react";
import { buildTrainingReply, buildVisualErrorReply } from "@/lib/support-canned";
import { Button } from "@/components/ui/button";

/** Respostas rápidas para o atendente inserir no composer (editáveis antes de enviar). */
const QUICK_REPLIES: { label: string; build: () => string }[] = [
  { label: "Saudação", build: () => "Olá! Sou do suporte Shadow. Como posso te ajudar hoje? ⚡" },
  { label: "Pedir dados", build: () => "Pra eu te ajudar certinho, me manda por favor:\n1. O e-mail do painel (BTmob)\n2. Um print do erro que aparece\nAssim consigo verificar aqui no sistema. 🙏" },
  { label: "Aguarde", build: () => "Só um instante, estou verificando isso aqui no sistema pra você. 🔎" },
  { label: "Atualizar", build: () => "Faz o seguinte: atualiza a página (puxa de cima pra baixo no celular ou aperta F5 no PC) e me diz se a sua licença apareceu aí." },
  { label: "Treinamento", build: buildTrainingReply },
  { label: "Network error", build: buildVisualErrorReply },
  { label: "Encerrar", build: () => "Posso ajudar em mais alguma coisa? Se estiver tudo certo, encerro o atendimento por aqui — qualquer coisa é só chamar. 🙏" },
];
import { cn } from "@/lib/utils";
import { useIsMobile } from "@/hooks/use-mobile";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";
import { playNotifyDing } from "@/lib/notify-sound";
import {
  SUPPORT_MEDIA_BUCKET,
  SUPPORT_MEDIA_MAX_BYTES,
  formatBytes,
  mediaFileName,
  mediaKind,
  safeMediaFileName,
} from "@/lib/support-media";
import { refineSupportReply, suggestSupportReply } from "@/lib/support-refine.functions";

type RefineTone = "formal" | "empatico" | "direto";

const REFINE_TONES: Array<{ tone: RefineTone; label: string }> = [
  { tone: "formal", label: "Formalizar" },
  { tone: "empatico", label: "Empático" },
  { tone: "direto", label: "Direto" },
];

type PendingMsg = {
  clientId: string;
  body: string | null;
  attachmentPath?: string;
  attachmentType?: string;
  attachmentName?: string;
  replyToId?: string | null;
  previewUrl?: string;
  status: "sending" | "failed";
  error?: string;
  created_at: string;
};

interface SupportChatProps {
  threadId: string;
  userId: string;
  isAdmin?: boolean;
  /** Nome exibido para as mensagens do cliente quando um admin está lendo. */
  customerName?: string;
  onNewMessage?: () => void;
  /** Chamado quando o servidor moveu o envio para outra conversa (thread reaberta). */
  onThreadMigrated?: (threadId: string) => void;
  /**
   * Texto vindo de fora (respostas rápidas do admin). O `nonce` permite inserir
   * o mesmo template várias vezes seguidas.
   */
  insertDraft?: { text: string; nonce: number } | null;
  /** Controles que a tela mãe quer ver na primeira linha do compositor (ex.: respostas rápidas). */
  composerExtras?: ReactNode;
  /** Controles extras da equipe na faixa de ferramentas (ex.: prioridade e categoria). */
  toolbarExtras?: ReactNode;
  /**
   * Estado de posse do atendimento (só a equipe). Com ele, o compositor mostra
   * "assumido por X", trava o campo para quem não é o dono e libera o botão
   * "Assumir" apenas quando a regra permite (cliente aguardando + dono inativo).
   */
  ownership?: {
    assignedTo: string | null;
    assignedName: string | null;
    assignedAt: string | null;
    lastCustomerAt: string | null;
    lastStaffAt: string | null;
  } | null;
  /** Chamado quando o atendente clica em "Assumir" dentro do compositor. */
  onAssume?: () => void;
  /** Indica que o "Assumir" está em andamento (desabilita o botão). */
  assuming?: boolean;
}

export type SenderInfo = {
  id: string;
  name: string;
  avatar: string | null;
  role: string;
  roleLabel: string;
};

type Group = {
  key: string;
  dayLabel: string;
  author: "me" | "staff" | "system";
  authorLabel: string;
  /** Identidade do atendente (foto/cargo) quando a mensagem é da equipe. */
  sender?: SenderInfo | undefined;
  messages: SupportMessage[];
};

const dayFormatter = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "long", year: "numeric" });

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86400000);
  const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  if (same(d, today)) return "Hoje";
  if (same(d, yesterday)) return "Ontem";
  return dayFormatter.format(d);
}

function hhmm(iso: string): string {
  return new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/**
 * Agrupa por dia e por autor em sequência.
 *
 * O rótulo depende de QUEM está vendo o chat:
 *  - suas próprias mensagens -> "Você"
 *  - mensagens da equipe      -> "Suporte Shadow"
 *  - mensagens do cliente vistas por um admin -> "Cliente"
 */
function groupMessages(
  msgs: SupportMessage[],
  userId: string,
  viewerIsAdmin: boolean,
  customerLabel = "Cliente",
  senders: Record<string, SenderInfo> = {},
): Group[] {
  const groups: Group[] = [];
  for (const m of msgs) {
    const mine = !!m.sender_id && m.sender_id === userId;
    const author: Group["author"] = m.is_system ? "system" : mine ? "me" : "staff";
    // Também mostramos identidade nas mensagens do próprio atendente, para a
    // equipe enxergar nome + cargo do lado das próprias respostas.
    const sender = m.is_admin && m.sender_id ? senders[m.sender_id] : undefined;
    const label = m.is_system
      ? "Assistente Shadow"
      : mine
        ? sender
          ? `${sender.name} · ${sender.roleLabel}`
          : "Você"
        : m.is_admin
          ? sender
            ? `${sender.name} · ${sender.roleLabel}`
            : "Suporte Shadow"
          : viewerIsAdmin
            ? customerLabel
            : "Suporte Shadow";
    const day = dayLabel(m.created_at);
    const last = groups[groups.length - 1];
    const withinWindow =
      last &&
      last.author === author &&
      last.authorLabel === label &&
      last.dayLabel === day &&
      new Date(m.created_at).getTime() -
        new Date(last.messages[last.messages.length - 1]!.created_at).getTime() <
        5 * 60 * 1000;
    if (withinWindow) {
      last!.messages.push(m);
    } else {
      groups.push({
        key: m.id || `${author}-${m.created_at}`,
        dayLabel: day,
        author,
        authorLabel: label,
        sender,
        messages: [m],
      });
    }
  }
  return groups;
}


const ROLE_STYLES: Record<string, string> = {
  admin: "border-primary/40 bg-primary/10 text-primary",
  support: "border-emerald-500/40 bg-emerald-500/10 text-emerald-400",
  moderator: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  staff: "border-border/50 bg-muted/40 text-muted-foreground",
};

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  support: "Moderador", // DB "support" = Moderador
  moderator: "Suporte", // DB "moderator" = Suporte
  staff: "Equipe Shadow",
};

function messageSender(m: SupportMessage, fallback?: SenderInfo): SenderInfo | undefined {
  if (!m.is_admin || m.is_system || !m.sender_id) return undefined;
  if (m.sender_name) {
    const role = m.sender_role ?? fallback?.role ?? "staff";
    return {
      id: m.sender_id ?? fallback?.id ?? "",
      name: m.sender_name,
      avatar: m.sender_avatar_url ?? fallback?.avatar ?? null,
      role,
      roleLabel: ROLE_LABELS[role] ?? ROLE_LABELS.staff,
    };
  }
  return fallback;
}

/** Mostra foto, nome e cargo do atendente para o cliente saber com quem fala. */
function SenderBadge({ sender }: { sender: SenderInfo }) {
  const initials = sender.name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  return (
    <span className="flex items-center gap-1.5">
      {sender.avatar ? (
        <img
          src={sender.avatar}
          alt={`Foto de ${sender.name}`}
          loading="lazy"
          className="h-5 w-5 rounded-full border border-border/50 object-cover"
        />
      ) : (
        <span className="flex h-5 w-5 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-[8px] font-bold text-primary">
          {initials || "S"}
        </span>
      )}
      <span className="font-medium normal-case text-foreground/90">{sender.name}</span>
      <span
        className={`rounded-full border px-1.5 py-px text-[8px] font-medium uppercase tracking-wider ${
          ROLE_STYLES[sender.role] ?? ROLE_STYLES['staff']
        }`}
      >
        {sender.roleLabel}
      </span>
    </span>
  );
}

/** Bolha de anexo: imagem, vídeo, áudio, PDF ou arquivo genérico. */
function Attachment({
  url,
  type,
  onZoom,
}: {
  url: string;
  type: string | null;
  onZoom: (url: string) => void;
}) {
  const [broken, setBroken] = useState(false);
  const kind = mediaKind(type, url);
  const name = mediaFileName(url);

  if (broken || kind === "file" || kind === "pdf") {
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="mt-2 flex items-center gap-2 rounded-lg border border-border/30 bg-muted/30 p-2 text-xs hover:bg-muted/50"
      >
        {kind === "pdf" ? <FileText className="h-4 w-4 shrink-0" /> : <Paperclip className="h-4 w-4 shrink-0" />}
        <span className="min-w-0 flex-1 truncate">{name}</span>
        <Download className="h-3.5 w-3.5 shrink-0 opacity-70" />
      </a>
    );
  }

  if (kind === "video") {
    return (
      <div className="mt-2 overflow-hidden rounded-lg border border-border/20 bg-black/30">
        <video
          src={url}
          controls
          preload="metadata"
          playsInline
          className="max-h-72 w-full"
          onError={() => setBroken(true)}
        />
      </div>
    );
  }

  return (
    <button
      type="button"
      className="group/img relative mt-2 block overflow-hidden rounded-lg border border-border/20"
      onClick={() => onZoom(url)}
      aria-label="Ampliar imagem do anexo"
    >
      <img
        src={url}
        alt={name}
        loading="lazy"
        decoding="async"
        onError={() => setBroken(true)}
        className="max-h-60 w-full cursor-zoom-in bg-black/20 object-contain"
      />
      <span className="absolute bottom-1 right-1 rounded bg-black/60 p-1 text-white opacity-0 transition-opacity group-hover/img:opacity-100">
        <ZoomIn className="h-3 w-3" />
      </span>
    </button>
  );
}


/** Mesmo limite validado no servidor — evita erro depois de escrever muito. */
const MAX_BODY = 4000;

export function SupportChat({
  threadId,
  userId,
  isAdmin = false,
  customerName,
  onNewMessage,
  onThreadMigrated,
  insertDraft,
  composerExtras,
  toolbarExtras,
  ownership,
  onAssume,
  assuming = false,
}: SupportChatProps) {
  const summaryState = useThreadSummary(threadId);

  // --- Posse do atendimento (quem pode responder) ---
  // Reavalia a cada 20s para que "travado" vire "pode assumir" sozinho quando o
  // dono fica inativo com o cliente aguardando.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!isAdmin || !ownership?.assignedTo) return;
    const id = window.setInterval(() => setNowTick(Date.now()), 20_000);
    return () => window.clearInterval(id);
  }, [
    isAdmin,
    ownership?.assignedTo,
    ownership?.assignedAt,
    ownership?.lastCustomerAt,
    ownership?.lastStaffAt,
  ]);

  const ownershipView = useMemo(() => {
    if (!isAdmin || !ownership) return null;
    return ticketOwnershipView(
      {
        assignedTo: ownership.assignedTo ?? null,
        assignedName: ownership.assignedName ?? null,
        assignedAt: ownership.assignedAt ?? null,
        lastCustomerAt: ownership.lastCustomerAt ?? null,
        lastStaffAt: ownership.lastStaffAt ?? null,
      },
      { userId, isAdmin },
      nowTick,
    );
  }, [isAdmin, ownership, userId, nowTick]);

  // Travado = atendimento de OUTRO atendente e ainda não posso assumir.
  const composerLocked = ownershipView?.status === "locked";
  // Posso assumir = dono inativo com cliente aguardando (botão "acende").
  const canTakeover = ownershipView?.status === "takeover";
  // Não sou o dono (travado OU posso assumir): em ambos o campo fica desabilitado
  // e a resposta começa pelo botão "Assumir". Dono/livre: campo liberado.
  const notOwner = composerLocked || canTakeover;
  const ownerName = ownershipView?.ownerName || "outro atendente";
  const [msgs, setMsgs] = useState<SupportMessage[]>([]);
  const [pending, setPending] = useState<PendingMsg[]>([]);
  const [loading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [body, setBody] = useState("");
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const refineRequest = useRef(createLatestRequest());
  // Rascunho por conversa: evita perder o texto ao trocar de ticket ou recarregar.
  const draftKey = `shadow:draft:${userId}:${threadId}`;
  const conversationScope = useRef(createConversationScope());
  const conversationVisit = conversationScope.current.enter(draftKey);
  const mounted = useRef(true);
  const isActiveConversation = () => mounted.current && conversationVisit();
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const restoredDraftKey = useRef<string | null>(null);
  const operations = useRef(createChatOperations());
  const refreshInFlight = useRef<Promise<void> | null>(null);
  const activeThreadRef = useRef(threadId);
  activeThreadRef.current = threadId;
  useEffect(() => {
    let saved = "";
    try {
      saved = readChatDraft(draftKey, window.localStorage);
    } catch { /* storage indisponível */ }
    bodyRef.current = saved;
    setBody(saved);
    restoredDraftKey.current = draftKey;
    // eslint-disable-next-line react-hooks/exhaustive-deps
   }, [threadId, userId]);
  useEffect(() => {
    try {
      if (typeof window === "undefined") return;
      if (restoredDraftKey.current !== draftKey) return;
      // The restore effect updates the ref synchronously, before this effect.
      if (body !== bodyRef.current) return;
      if (body.trim()) window.localStorage.setItem(draftKey, body);
      else window.localStorage.removeItem(draftKey);
    } catch { /* storage indisponível */ }
  }, [body, draftKey]);
  const [uploading, setUploading] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(0);
  const [replyTo, setReplyTo] = useState<SupportMessage | null>(null);
  const [zoomedAttachment, setZoomedAttachment] = useState<{ scopeKey: string; url: string } | null>(null);
  const zoomUrl = zoomedAttachment?.scopeKey === draftKey ? zoomedAttachment.url : null;
  const setZoomUrl = (url: string | null) => setZoomedAttachment(url ? { scopeKey: draftKey, url } : null);
  const [refining, setRefining] = useState<null | RefineTone>(null);
  const [preRefine, setPreRefine] = useState<string | null>(null);
  useEffect(() => {
    setRefining(null);
    return () => { refineRequest.current.cancel(); };
  }, [threadId, userId]);

  const listFn = useServerFn(listMessages);
  const sendFn = useServerFn(sendMessage);
  const markReadFn = useServerFn(markThreadReadByCustomer);
  const markSeenFn = useServerFn(markSupportMessagesSeen);
  const markSeen = () => {
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
    markSeenFn({ data: { threadId } }).catch(() => {});
  };
  const refineFn = useServerFn(refineSupportReply);
  const suggestFn = useServerFn(suggestSupportReply);
  const [suggesting, setSuggesting] = useState(false);

  // Gera uma resposta do zero a partir do contexto e coloca no campo pra revisar.
  const handleSuggest = async () => {
    if (suggesting || refining) return;
    const originalBody = body;
    const isCurrent = refineRequest.current.begin();
    setSuggesting(true);
    try {
      const res: any = await suggestFn({ data: { threadId } });
      if (!isCurrent() || !isActiveConversation() || bodyRef.current !== originalBody) return;
      if (res?.text) {
        if (originalBody.trim()) setPreRefine(originalBody);
        setBody(res.text);
        toast.success("Sugestão gerada — revise e edite antes de enviar.");
      }
    } catch (e: any) {
      if (!isCurrent() || !isActiveConversation()) return;
      toast.error(supportErrorMessage(e, "Não foi possível sugerir uma resposta agora."));
    } finally {
      if (isCurrent()) setSuggesting(false);
    }
  };

  const handleRefine = async (tone: RefineTone) => {
    const draft = body.trim();
    if (!draft || refining) return;
    const originalBody = body;
    const isCurrent = refineRequest.current.begin();
    setRefining(tone);
    try {
      const res: any = await refineFn({ data: { threadId, draft, tone } });
      if (!isCurrent() || !isActiveConversation() || bodyRef.current !== originalBody) return;
      if (res?.text) {
        setPreRefine(draft);
        setBody(res.text);
        toast.success("Texto reformulado — revise antes de enviar.");
      }
    } catch (e: any) {
      if (!isCurrent() || !isActiveConversation()) return;
      toast.error(supportErrorMessage(e, "Não foi possível reformular o texto agora."));
    } finally {
      if (isCurrent()) setRefining(null);
    }
  };

  const listRef = useRef<HTMLDivElement>(null);
  // Estado do botão "Carregar histórico" e posição de leitura ao paginar.
  const historyBtnRef = useRef({ ...initialHistoryButtonState });
  const restoreScrollRef = useRef<number | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Insere o template escolhido no campo de mensagem (sem enviar sozinho).
  const lastDraftNonce = useRef<number | null>(null);
  useEffect(() => {
    if (!insertDraft || insertDraft.nonce === lastDraftNonce.current) return;
    lastDraftNonce.current = insertDraft.nonce;
    setBody((prev) => {
      const base = prev.trim();
      return (base ? `${base}\n\n${insertDraft.text}` : insertDraft.text).slice(0, MAX_BODY);
    });
    requestAnimationFrame(() => {
      const el = textRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    });
  }, [insertDraft]);

  // Campo cresce com o conteúdo (1 linha → máx), em vez de um bloco fixo que
  // come a tela no celular. Reage a digitação, templates, reformular e envio.
  useEffect(() => {
    const el = textRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 200) + "px";
  }, [body]);
  // Refs evitam closure velha dentro da assinatura do tempo real.
  const atBottomRef = useRef(true);
  const pendingRef = useRef<PendingMsg[]>([]);
  const msgIdsRef = useRef<Set<string>>(new Set());
  const [dragActive, setDragActive] = useState(false);
  // Contador de entrar/sair: o drag passa por vários elementos filhos (lista de
  // mensagens, bolhas, compositor) e sem isso o overlay piscava e o drop falhava.
  const dragDepth = useRef(0);
  // No celular as ferramentas do compositor (respostas rápidas + reformular IA)
  // começam recolhidas pra sobrar altura pras mensagens.
  const isMobile = useIsMobile();
  const [composerToolsOpen, setComposerToolsOpen] = useState(false);
  const [connection, setConnection] = useState<"live" | "reconnecting" | "offline">("reconnecting");
  const [loadError, setLoadError] = useState(false);
  const [senders, setSenders] = useState<Record<string, SenderInfo>>({});
  // "Digitando…" em tempo real (broadcast, sem gravar nada no banco).
  const [peerTyping, setPeerTyping] = useState<string | null>(null);
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSentRef = useRef(0);
  const lastResyncRef = useRef(0);
  const notifyTyping = () => {
    const now = Date.now();
    if (now - lastTypingSentRef.current < 2500) return;
    lastTypingSentRef.current = now;
    void channelRef.current
      ?.send({ type: "broadcast", event: "typing", payload: { uid: userId, admin: isAdmin } })
      .catch(() => {});
  };

  useEffect(() => {
    atBottomRef.current = atBottom;
  }, [atBottom]);

  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  useEffect(() => {
    msgIdsRef.current = new Set(msgs.map((m) => m.id));
  }, [msgs]);

  const sendersRef = useRef<Record<string, SenderInfo>>({});
  // Evita recarregar a conversa em loop quando um atendente ainda não tem ficha.
  const requestedSendersRef = useRef<Set<string>>(new Set());
  // Libera as pré-visualizações locais ao sair do chat (evita vazar memória).
  useEffect(
    () => () => {
      for (const p of pendingRef.current) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
    },
    [],
  );

  useEffect(() => {
    sendersRef.current = senders;
  }, [senders]);

  const groups = useMemo(
    () => groupMessages(msgs, userId, isAdmin, customerName || "Cliente", senders),
    [msgs, userId, isAdmin, customerName, senders],
  );

  // Atendente que está REALMENTE conduzindo: quem mais respondeu nesta conversa
  // (desempate pelo mais recente). Assim uma mensagem pontual de alguém de cargo
  // maior (ex.: o dono passando) não "rouba" o lugar de quem está atendendo.
  const currentAgent = useMemo(() => {
    if (isAdmin) return undefined;
    const count = new Map<string, number>();
    const lastIdx = new Map<string, number>();
    msgs.forEach((m, i) => {
      if (m.is_admin && !m.is_system && m.sender_id && senders[m.sender_id]) {
        count.set(m.sender_id, (count.get(m.sender_id) ?? 0) + 1);
        lastIdx.set(m.sender_id, i);
      }
    });
    if (count.size === 0) return undefined;
    let bestId: string | undefined;
    for (const [id, n] of count) {
      if (!bestId) { bestId = id; continue; }
      const bn = count.get(bestId)!;
      if (n > bn || (n === bn && lastIdx.get(id)! > lastIdx.get(bestId)!)) bestId = id;
    }
    return bestId ? senders[bestId] : undefined;
  }, [msgs, senders, isAdmin]);

  // Para o staff: o cliente falou de preço/desconto? Então mostramos o teto.
  const pricingIntent = useMemo(() => {
    if (!isAdmin) return false;
    const re = /pre[çc]o|valor|quanto|custa|desconto|pagar|pago|barat|promo|vital[íi]cio|mensal|semanal|r\$|reais|pila|conto/i;
    return msgs
      .slice(-8)
      .some((m) => !m.is_admin && !m.is_system && m.body && re.test(m.body));
  }, [msgs, isAdmin]);

  // Mensagens recentes do cliente (em ordem), para detectar o ÚLTIMO produto
  // que ele falou — o aviso prioriza o mais recente.
  const customerMessages = useMemo(() => {
    if (!isAdmin) return [] as string[];
    return msgs
      .filter((m) => !m.is_admin && !m.is_system && m.body)
      .slice(-5)
      .map((m) => m.body as string);
  }, [msgs, isAdmin]);


  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior });
    setUnseen(0);
  };

  const performLoadMessages = async (before?: string, background = false) => {
    const release = operations.current.begin(before ? "history" : "refresh");
    if (!release) return;
    if (before) setLoadingOlder(true);
    try {
      // Timeout: quando a aba congela (trocar de app/aba no celular), o fetch
      // pode ficar PRESO pra sempre. Sem settle, os locks (refreshInFlight +
      // operations) nunca liberam e toda recarga seguinte vira no-op — aí só o
      // F5 destrava. O race garante que a promise sempre resolve/rejeita.
      const r: any = await Promise.race([
        listFn({ data: { threadId, limit: 30, before } }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("timeout ao carregar mensagens")), 15000)),
      ]);
      if (!isActiveConversation()) return;
      setLoadError(false);
      const newMsgs = normalizeSupportMessages(r.messages, threadId);
      if (!before && historyBtnRef.current.firstLoadDone) {
        const incoming = newMsgs.filter((m) => m.sender_id !== userId && !msgIdsRef.current.has(m.id));
        for (const m of incoming) msgIdsRef.current.add(m.id);
        if (incoming.length) {
          if (!atBottomRef.current) setUnseen((count) => count + incoming.length);
          markSeen();
        }
      }
      if (r.senders) setSenders((prev) => ({ ...prev, ...r.senders }));
      if (before) restoreScrollRef.current = listRef.current?.scrollHeight ?? null;
      // Sempre mesclamos: recarregar (reconexão, aba voltando) não pode apagar
      // o histórico antigo que o cliente já abriu nem mensagens em tempo real.
      setMsgs((prev) => {
        const byId = new Map(prev.map((m) => [m.id, m]));
        for (const m of newMsgs) byId.set(m.id, m);
        return Array.from(byId.values()).sort((a, b) =>
          a.created_at === b.created_at ? (a.id < b.id ? -1 : 1) : a.created_at < b.created_at ? -1 : 1,
        );
      });
      // Só a carga inicial e as cargas de histórico mexem no botão "Carregar
      // histórico"; o refresh da cauda (reconexão, polling de "visto") nunca
      // reabre o botão depois que o histórico acabou.
      const kind = before ? "history" : historyBtnRef.current.firstLoadDone ? "refresh" : "initial";
      historyBtnRef.current = reduceHistoryButton(historyBtnRef.current, { kind, serverHasMore: !!r.hasMore });
      setHasMore(historyBtnRef.current.hasMore);
    } catch (e: any) {
      if (!isActiveConversation()) return;
      if (before) restoreScrollRef.current = null;
      setLoadError(true);
      // eslint-disable-next-line no-console
      console.error("[SupportChat] listMessages error:", e);
      if (!background) toast.error("Erro ao carregar mensagens");
    } finally {
      release();
      if (isActiveConversation()) {
        setLoading(false);
        if (before) setLoadingOlder(false);
      }
    }
  };

  const loadMessages = (before?: string, background = false): Promise<void> => {
    if (before) return performLoadMessages(before);
    const running = refreshInFlight.current;
    if (running) return running;
    const request = performLoadMessages(undefined, background);
    refreshInFlight.current = request;
    void request.finally(() => {
      if (refreshInFlight.current === request) refreshInFlight.current = null;
    });
    return request;
  };


  useEffect(() => {
    operations.current.reset();
    refreshInFlight.current = null;
    setLoading(true);
    setLoadingOlder(false);
    setAtBottom(true);
    atBottomRef.current = true;
    setSenders({});
    sendersRef.current = {};
    lastResyncRef.current = 0;
    setUploading(false);
    setDragActive(false);
    setMsgs([]);
    setUnseen(0);
    setHasMore(false);
    historyBtnRef.current = { ...initialHistoryButtonState };
    restoreScrollRef.current = null;
    setLoadError(false);
    setConnection(navigator.onLine ? "reconnecting" : "offline");
    // Ao trocar de conversa, nada da anterior pode vazar para esta.
    setReplyTo(null);
    setPreRefine(null);
    setZoomUrl(null);
    setPending((prev) => {
      for (const p of prev) if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      return [];
    });
    msgIdsRef.current = new Set();
    requestedSendersRef.current = new Set();
    loadMessages();
    if (!isAdmin) {
      markReadFn({ data: { threadId } }).catch(() => {});
    }
    markSeen();

    const ch = supabase
      .channel(`thread-messages-${threadId}-${crypto.randomUUID()}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "support_messages", filter: `thread_id=eq.${threadId}` },
        (payload) => {
          if (!isActiveConversation()) return;
          const next = normalizeSupportMessage(payload.new, threadId);
          if (!next.id || msgIdsRef.current.has(next.id)) return;
          msgIdsRef.current.add(next.id);
          if (
            next.is_admin &&
            next.sender_id &&
            !next.sender_name &&
            !sendersRef.current[next.sender_id] &&
            !requestedSendersRef.current.has(next.sender_id)
          ) {
            // Atendente novo na conversa: buscamos nome/foto/cargo dele uma única vez.
            requestedSendersRef.current.add(next.sender_id);
            void loadMessages();
          }
          if (next.sender_id !== userId) {
            setPeerTyping(null);
            markSeen();
            playNotifyDing();
            onNewMessage?.();
            if (!atBottomRef.current) setUnseen((u) => u + 1);
          }
          setMsgs((prev) =>
            prev.some((m) => m.id === next.id)
              ? prev
              : [...prev, next].sort((a, b) =>
                  a.created_at === b.created_at
                    ? a.id < b.id
                      ? -1
                      : 1
                    : a.created_at < b.created_at
                      ? -1
                      : 1,
                ),
          );
          // Reconcilia a mensagem otimista: se este insert é o eco de um envio
          // nosso (mesmo client_id), remove o pendente — mesmo que o POST tenha
          // perdido a resposta e ele estivesse marcado como "falhou" (fantasma).
          if (next.client_id) {
            setPending((prev) => {
              const done = prev.find((p) => p.clientId === next.client_id);
              if (!done) return prev;
              if (done.previewUrl) URL.revokeObjectURL(done.previewUrl);
              return prev.filter((p) => p.clientId !== next.client_id);
            });
          }
        },
      )
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "support_messages", filter: `thread_id=eq.${threadId}` },
        (payload) => {
          if (!isActiveConversation()) return;
          const upd = normalizeSupportMessage(payload.new, threadId);
          if (!upd.id) return;
          setMsgs((prev) => prev.map((m) => (m.id === upd.id ? { ...m, read_at: upd.read_at } : m)));
        },
      )
      .subscribe((status) => {
        if (!isActiveConversation()) return;
        setConnection(!navigator.onLine ? "offline" : status === "SUBSCRIBED" ? "live" : "reconnecting");
        if (status !== "SUBSCRIBED") return;
        // Finish the pre-subscription snapshot, then reconcile the startup gap.
        void (async () => {
          await refreshInFlight.current;
          if (isActiveConversation()) await loadMessages();
        })();
      });
    const typingChannel = supabase.channel(`thread-typing-${threadId}`)
      .on("broadcast", { event: "typing" }, ({ payload }: any) => {
        if (!isActiveConversation() || !payload || payload.uid === userId || !!payload.admin === isAdmin) return;
        setPeerTyping(payload.admin ? "Atendente" : (customerName || "Cliente"));
        if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
        typingTimerRef.current = setTimeout(() => {
          if (isActiveConversation()) setPeerTyping(null);
        }, 4000);
      }).subscribe();
    channelRef.current = typingChannel;
    setPeerTyping(null);

    // Rede/aba voltando: reconciliar a conversa.
    // Ao voltar para a aba, recarrega e marca como visto o que chegou enquanto
    // ela estava escondida (antes ficava "Não visto" para sempre).
    const resync = () => {
      if (document.visibilityState !== "visible") return;
      if (!navigator.onLine) { setConnection("offline"); return; }
      setConnection((state) => state === "offline" ? "reconnecting" : state);
      const now = Date.now();
      // focus + visibilitychange disparam juntos: evita consultas repetidas.
      if (now - lastResyncRef.current < 3000) return;
      lastResyncRef.current = now;
      // Recarga silenciosa (background): se demorar/falhar ao voltar pra aba,
      // não joga toast de erro na cara; o importante é puxar o que chegou.
      void loadMessages(undefined, true);
      markSeen();
    };
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("online", resync);
    window.addEventListener("focus", resync);
    const offline = () => setConnection("offline");
    window.addEventListener("offline", offline);

    return () => {
      document.removeEventListener("visibilitychange", resync);
      window.removeEventListener("online", resync);
      window.removeEventListener("focus", resync);
      window.removeEventListener("offline", offline);
      channelRef.current = null;
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
      supabase.removeChannel(ch);
      supabase.removeChannel(typingChannel);
    };
  }, [threadId, userId]);


  // Atualiza a conversa quando o canal em tempo real está indisponível.
  const hasMyUnseen = msgs.some((m: any) => m.sender_id === userId && !m.is_system && !m.read_at && !String(m.id).startsWith("tmp"));
  useEffect(() => {
    if (connection === "offline" || (connection === "live" && !hasMyUnseen)) return;
    const delay = connection === "live" ? 15000 : 8000;
    const id = window.setInterval(() => {
      if (navigator.onLine && document.visibilityState === "visible") {
        void loadMessages(undefined, true);
      }
    }, delay);
    return () => window.clearInterval(id);
  }, [connection, hasMyUnseen, threadId, userId]);

  // Fecha o visualizador de imagem com Esc.
  useEffect(() => {
    if (!zoomUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomUrl(null);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [zoomUrl]);

  useEffect(() => {
    // Paginação de histórico: mantém a mensagem que a pessoa estava lendo na
    // tela, em vez de rolar para o final e esconder o que acabou de carregar.
    if (restoreScrollRef.current != null && listRef.current) {
      const el = listRef.current;
      el.scrollTop = el.scrollHeight - restoreScrollRef.current + el.scrollTop;
      restoreScrollRef.current = null;
      return;
    }
    if (!loadingOlder && atBottom) scrollToBottom();
  }, [msgs.length, pending.length]);

  /**
   * Voltou a internet? Reenviamos sozinhos as mensagens que falharam, na ordem
   * em que o cliente escreveu — ele não precisa clicar em "tentar de novo".
   */
  const handleSendRef = useRef<((...a: any[]) => Promise<void>) | null>(null);
  useEffect(() => {
    const retryFailed = async () => {
      const isCurrentVisit = conversationScope.current.enter(draftKey);
      const failed = pendingRef.current.filter((p) => p.status === "failed");
      for (const item of failed) {
        if (!mounted.current || !isCurrentVisit()) return;
        try {
          await handleSendRef.current?.(undefined, undefined, item.clientId);
        } catch { /* mantém marcada como falha */ }
      }
    };
    window.addEventListener("online", retryFailed);
    return () => window.removeEventListener("online", retryFailed);
  }, [draftKey]);

  const handleSend = async (
    attachmentPathArg?: string,
    attachmentTypeArg?: string,
    retryOf?: string,
    meta?: { name?: string; previewUrl?: string; voiceRecording?: boolean },
  ) => {
    if (!isActiveConversation()) return;
    // Defesa no cliente: só o dono responde. Travado = ainda não posso assumir;
    // "pode assumir" = clique em Assumir primeiro (o servidor também bloqueia).
    if (notOwner) {
      toast.error(
        canTakeover
          ? `Clique em "Assumir" para responder — este atendimento está com ${ownerName}.`
          : `Este atendimento está com ${ownerName}. Você poderá assumir quando o cliente estiver aguardando e ${ownerName} não responder por alguns minutos.`,
      );
      return;
    }
    const previous = retryOf ? pendingRef.current.find((p) => p.clientId === retryOf) : undefined;
    if (retryOf && (!previous || previous.status !== "failed")) return;
    const text = (retryOf ? previous?.body ?? "" : meta?.voiceRecording ? "" : bodyRef.current.trim()).slice(0, MAX_BODY);
    // Reenvio de anexo reaproveita o arquivo que já subiu para o storage.
    const attachmentPath = attachmentPathArg ?? previous?.attachmentPath;
    const attachmentType = attachmentTypeArg ?? previous?.attachmentType;
    if (!text && !attachmentPath) return;
    const release = operations.current.begin(retryOf ? `retry:${retryOf}` : "compose");
    if (!release) return;
    const replyToId = retryOf ? previous?.replyToId ?? null : replyTo?.id ?? null;

    if (typeof navigator !== "undefined" && navigator.onLine === false && !retryOf) {
      toast.error("Você está sem internet. A mensagem será enviada assim que a conexão voltar.");
    }

    // UUID puro: o mesmo identificador vai ao servidor como chave de
    // idempotência — um reenvio nunca grava a mensagem duas vezes.
    const clientId = retryOf ?? crypto.randomUUID();
    const newPending: PendingMsg = {
      clientId,
      body: text || null,
      replyToId,
      ...(attachmentPath ? { attachmentPath } : {}),
      ...(attachmentType ? { attachmentType } : {}),
      ...(meta?.name ?? previous?.attachmentName ? { attachmentName: meta?.name ?? previous?.attachmentName } : {}),
      ...(meta?.previewUrl ?? previous?.previewUrl ? { previewUrl: meta?.previewUrl ?? previous?.previewUrl } : {}),
      status: "sending",
      created_at: new Date().toISOString(),
    };

    if (!isActiveConversation()) return;
    setPending((prev) =>
      retryOf ? prev.map((p) => (p.clientId === retryOf ? newPending : p)) : [...prev, newPending],
    );
    if (!retryOf) {
      if (!meta?.voiceRecording) {
        bodyRef.current = "";
        setBody("");
      }
      setReplyTo(null);
      // The snapshot is consumed; a newly typed draft or uploaded file may send.
      release();
    }

    try {
      const res: any = await sendFn({
        data: {
          threadId,
          body: text || undefined,
          attachmentPath,
          attachmentType,
          replyToId: replyToId ?? undefined,
          clientId,
        },
      });
      // Se o usuário trocou de conversa enquanto o envio estava em andamento,
      // o resultado pertence à conversa antiga: não toca no estado visual da
      // nova (a mensagem já está gravada e chega pelo realtime da thread certa).
      if (!isActiveConversation()) return;
      // O servidor pode reabrir/reaproveitar outra conversa (thread fechada).
      // Nesse caso avisamos a página para seguir a conversa nova, senão o
      // cliente ficaria olhando um canal onde nada mais chega.
      const serverThreadId = typeof res?.thread_id === "string" ? res.thread_id : null;
      if (serverThreadId && serverThreadId !== threadId) {
        onThreadMigrated?.(serverThreadId);
      }
      setMsgs((prev) => {
        const normalized = normalizeSupportMessage(res, threadId);
        if (prev.some((m) => m.id === normalized.id)) return prev;
        return [...prev, normalized];
      });
      setPending((prev) => {
        const done = prev.find((p) => p.clientId === clientId);
        if (done?.previewUrl) URL.revokeObjectURL(done.previewUrl);
        return prev.filter((p) => p.clientId !== clientId);
      });
      setAtBottom(true);
    } catch (e: any) {
      if (!isActiveConversation()) return;
      const message = supportErrorMessage(e, "Falha ao enviar a mensagem.");
      setPending((prev) =>
        prev.map((p) => (p.clientId === clientId ? { ...p, status: "failed", error: message } : p)),
      );
      toast.error(message);
    } finally {
      release();
    }
    return true;
  };

  handleSendRef.current = handleSend as any;

  /** Sobe o arquivo para o storage e envia como anexo. */
  const uploadAndSend = async (file: File, voiceRecording = false): Promise<boolean> => {
    if (!isActiveConversation()) return false;
    if (file.size > SUPPORT_MEDIA_MAX_BYTES) {
      toast.error(`Arquivo muito grande (${formatBytes(file.size)}). O limite é ${formatBytes(SUPPORT_MEDIA_MAX_BYTES)}.`);
      return false;
    }
    if (file.size === 0) {
      toast.error("Esse arquivo está vazio.");
      return false;
    }
    const release = operations.current.begin("upload");
    if (!release) return false;
    const isImage = (file.type || "").startsWith("image/");
    const previewUrl = isImage ? URL.createObjectURL(file) : undefined;
    setUploading(true);
    const toastId = toast.loading(`Enviando ${file.name}…`);
    let previewTransferred = false;
    try {
      const safeName = safeMediaFileName(file.name || "arquivo");
      const { createSupportUploadUrl } = await import("@/lib/support.functions");
      const { putToSignedUrl } = await import("@/lib/signed-upload");
      if (!isActiveConversation()) return false;
      const ticket = await createSupportUploadUrl({ data: { threadId, filename: safeName } });
      if (!isActiveConversation()) return false;
      const path = ticket.path;
      await putToSignedUrl(ticket.uploadUrl, file, file.type || "application/octet-stream");
      toast.dismiss(toastId);
      if (!isActiveConversation()) {
        // O atendente trocou de conversa durante o envio: não mexe no rascunho da nova.
        return false;
      }
      const queued = await handleSend(path, file.type || "application/octet-stream", undefined, {
        name: file.name,
        voiceRecording,
        ...(previewUrl ? { previewUrl } : {}),
      });
      previewTransferred = Boolean(queued);
      return previewTransferred;
    } catch (err: any) {
      if (isActiveConversation()) toast.error(err?.message || "Falha ao anexar o arquivo.");
      return false;
    } finally {
      release();
      toast.dismiss(toastId);
      if (!previewTransferred && previewUrl) URL.revokeObjectURL(previewUrl);
      if (isActiveConversation()) setUploading(false);
    }
  };

  const bubbleClass = (author: Group["author"]) =>
    author === "system"
      ? "bg-cyan/10 border border-cyan/40 text-cyan"
      : author === "me"
        ? "bg-primary text-primary-foreground"
        : "bg-card/80 border border-border/50";

  return (
    <div
      className="relative flex flex-col h-full bg-background/40 backdrop-blur-sm border border-border/40 rounded-lg overflow-hidden"
      onDragEnter={(e) => {
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        dragDepth.current += 1;
        setDragActive(true);
      }}
      onDragOver={(e) => {
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        // preventDefault + dropEffect são obrigatórios: sem eles o navegador
        // rejeita o drop (ou abre o arquivo numa nova aba).
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        dragDepth.current -= 1;
        if (dragDepth.current <= 0) {
          dragDepth.current = 0;
          setDragActive(false);
        }
      }}
      onDrop={(e) => {
        if (!Array.from(e.dataTransfer.types).includes("Files")) return;
        e.preventDefault();
        dragDepth.current = 0;
        setDragActive(false);
        const file = Array.from(e.dataTransfer.files ?? [])[0];
        if (file) void uploadAndSend(file);
      }}
    >
      {dragActive && (
        <div className="pointer-events-none absolute inset-0 z-50 flex items-center justify-center border-2 border-dashed border-primary/60 bg-background/80 text-sm font-mono uppercase tracking-widest text-primary">
          Solte o arquivo para anexar
        </div>
      )}
      <Toolbar role="status" className="bg-background/40">
        <ToolbarLabel>
          {connection === "live" ? <span className="h-1.5 w-1.5 rounded-full bg-primary" /> : connection === "offline" ? <AlertCircle className="h-3 w-3 text-destructive" /> : <Loader2 className="h-3 w-3 animate-spin" />}
          {connection === "live" ? "Chat conectado" : connection === "offline" ? "Sem internet" : "Reconectando · atualizando mensagens"}
        </ToolbarLabel>
        {summaryState.summary?.protocol && (
          <ToolbarLabel className="hidden sm:inline-flex">
            <Hash className="h-3 w-3" /> {summaryState.summary.protocol}
          </ToolbarLabel>
        )}
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {toolbarExtras}
        <ToolbarGroup label="Ferramentas da conversa">
          <SupportSummaryTrigger state={summaryState} />
          {isAdmin && <SupportMediaGallery key={threadId} threadId={threadId} />}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className={cn(toolbarItem, "px-2")}
            title="Atualizar conversa"
            aria-label="Atualizar conversa"
            onClick={() => void loadMessages()}
          >
            <RotateCw className="h-3 w-3" />
          </Button>
        </ToolbarGroup>
        </div>
      </Toolbar>
      {isAdmin && <PriceHintBar customerMessages={customerMessages} intent={pricingIntent} />}
      {currentAgent && (
        <div className="flex items-center gap-2 border-b border-border/40 bg-gradient-to-r from-emerald-500/[0.06] to-transparent px-3 py-2">
          <span className="flex items-center gap-1.5 font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" /> Falando com
          </span>
          <SenderBadge sender={currentAgent} />
        </div>
      )}
      {!isAdmin && (
        <div className="flex items-center justify-end gap-2 border-b border-border/40 bg-card/20 px-3 py-1.5">
          <Button type="button" variant="ghost" size="sm" className="mr-auto h-7 gap-1 text-xs" disabled={!!body.trim() || pending.length > 0} title="Preparar confirmação de resolução para enviar" onClick={() => setBody("Resolvido, agora está tudo funcionando.")}><CheckCheck className="h-3 w-3" />Problema resolvido</Button>
          <span className="hidden font-mono text-[9px] uppercase tracking-widest text-muted-foreground sm:inline">
            Só informe se o atendente pedir
          </span>
          <SecurityPinCard compact />
        </div>
      )}
      <SupportSummaryBody state={summaryState} />

      <div

        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
          setAtBottom(bottom);
          if (bottom) setUnseen(0);
        }}
        className="chat-canvas flex-1 overflow-y-auto px-3 sm:px-4 py-3 space-y-2.5"
      >
        {hasMore && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full text-[10px] uppercase font-mono"
            disabled={loadingOlder || loading}
            onClick={() => {
              const before = msgs[0]?.created_at;
              if (before) void loadMessages(before);
            }}
          >
            {loadingOlder ? <Loader2 className="animate-spin h-3 w-3" /> : "Carregar histórico"}
          </Button>
        )}

        {loading && (
          <div className="space-y-3 py-2" aria-busy="true" aria-label="Carregando conversa">
            {[
              { me: false, w: "w-3/5" },
              { me: true, w: "w-2/5" },
              { me: false, w: "w-4/5" },
              { me: true, w: "w-1/2" },
              { me: false, w: "w-1/3" },
            ].map((b, i) => (
              <div key={i} className={`flex ${b.me ? "justify-end" : "justify-start"}`}>
                <div className={`h-10 ${b.w} max-w-[75%] animate-pulse rounded-2xl ${b.me ? "bg-primary/15" : "bg-muted/50"}`} />
              </div>
            ))}
          </div>
        )}

        {loadError && <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 p-3 text-xs text-destructive">Não foi possível atualizar a conversa.<Button variant="outline" size="sm" onClick={() => void loadMessages()}>Tentar novamente</Button></div>}
        {!loading && !loadError && msgs.length === 0 && pending.length === 0 && (
          <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-muted-foreground">
            <Bot className="h-6 w-6 opacity-60" />
            <p className="text-sm">Nenhuma mensagem ainda.</p>
            <p className="text-xs max-w-xs">
              Descreva o problema com o máximo de detalhes (e-mail do painel, print do erro) para
              agilizar o atendimento.
            </p>
          </div>
        )}

        {groups.map((g, gi) => {
          const showDay = gi === 0 || groups[gi - 1]!.dayLabel !== g.dayLabel;
          return (
            <div key={g.key} className="space-y-2">
              {showDay && (
                <div className="flex justify-center py-1">
                  <span className="rounded-full border border-border/40 bg-muted/60 px-3 py-1 text-[10px] font-mono uppercase tracking-widest text-muted-foreground shadow-sm">
                    {g.dayLabel}
                  </span>
                </div>
              )}

              <div
                className={`flex flex-col gap-0.5 ${
                  g.author === "me" ? "items-end" : g.author === "system" ? "items-center" : "items-start"
                }`}
              >
                <div className="flex items-center gap-1.5 px-1 pb-0.5 text-[10px] font-mono uppercase tracking-wide text-muted-foreground">
                  {g.sender ? (
                    <SenderBadge sender={g.sender} />
                  ) : (
                    <>
                      {g.author === "system" ? (
                        <Bot className="h-3 w-3" />
                      ) : g.author === "staff" ? (
                        <ShieldCheck className="h-3 w-3" />
                      ) : (
                        <User className="h-3 w-3" />
                      )}
                      <span>{g.authorLabel}</span>
                    </>
                  )}
                </div>

                {g.messages.map((m, mi) => {
                  const quoted = m.reply_to_id ? msgs.find((q) => q.id === m.reply_to_id) : null;
                  const staffSender = messageSender(m, g.sender);
                  const isLast = mi === g.messages.length - 1;
                  // Rabinho da bolha só na última do bloco, como no WhatsApp.
                  const tail =
                    g.author === "system"
                      ? ""
                      : isLast
                        ? g.author === "me"
                          ? "rounded-br-sm"
                          : "rounded-bl-sm"
                        : "";
                  const initials = staffSender?.name
                    ?.split(/\s+/)
                    .slice(0, 2)
                    .map((p) => p[0]?.toUpperCase() ?? "")
                    .join("") || "S";
                  return (
                  <div
                    key={m.id}
                    className={`group/msg relative w-fit max-w-[88%] sm:max-w-[78%] rounded-2xl shadow-sm ${tail} ${staffSender ? "pl-4 pr-5 py-3" : "px-4 py-2.5"} ${bubbleClass(g.author)} ${
                      g.author === "system" ? "text-center" : ""
                    }`}
                  >

                    {staffSender && (
                      <div className="mb-2 flex items-center gap-2 border-b border-border/20 pb-2">
                        {staffSender.avatar ? (
                          <img
                            src={staffSender.avatar}
                            alt={`Foto de ${staffSender.name}`}
                            loading="lazy"
                            className="h-7 w-7 rounded-full border border-border/50 object-cover"
                          />
                        ) : (
                          <span className="flex h-7 w-7 items-center justify-center rounded-full border border-primary/30 bg-primary/10 text-[10px] font-bold text-primary">
                            {initials}
                          </span>
                        )}
                        <div className="flex flex-col leading-none">
                          <span className="text-xs font-semibold text-foreground/90">{staffSender.name}</span>
                          <span className={`mt-0.5 w-fit rounded-full border px-1.5 py-px text-[8px] tracking-widest ${ROLE_STYLES[staffSender.role] ?? ROLE_STYLES['staff']}`}>
                            {staffSender.roleLabel}
                          </span>
                        </div>
                      </div>
                    )}
                    {g.author === "staff" && !staffSender && (
                      <div className="mb-2 flex items-center gap-2 border-b border-border/20 pb-2 text-muted-foreground">
                        <span className="flex h-7 w-7 items-center justify-center rounded-full border border-border/50 bg-muted/50">
                          <ShieldCheck className="h-3.5 w-3.5" />
                        </span>
                        <span className="text-xs font-medium">{g.authorLabel}</span>
                      </div>
                    )}
                    {quoted && (
                      <div className="mb-2 rounded-lg border-l-2 border-current/40 bg-black/20 px-2.5 py-1.5 text-xs opacity-80">
                        <span className="block font-mono text-[9px] uppercase tracking-wide opacity-70">
                          Respondendo
                        </span>
                        <span className="line-clamp-2 break-words">
                          {quoted.body || "Anexo"}
                        </span>
                      </div>
                    )}
                    {g.author !== "system" && (
                      <button
                        type="button"
                        aria-label="Responder mensagem"
                        onClick={() => setReplyTo(m)}
                        className="absolute -top-2 right-2 hidden rounded-full border border-border/40 bg-background p-1 text-muted-foreground shadow group-hover/msg:block hover:text-foreground"
                      >
                        <Reply className="h-3 w-3" />
                      </button>
                    )}
                    {/* Marcadores de ação ([shadow-action:*]) viram botões e NUNCA
                        aparecem como texto cru — valem em qualquer mensagem (sistema,
                        admin ou assistente), não só nas de sistema. */}
                    {(() => {
                      const text = (m.body ?? "").replace(RENEWAL_ACTION, "").replace(TRAINING_ACTION, "").trim();
                      return text ? (
                        <p className="text-base leading-relaxed whitespace-pre-wrap break-words [overflow-wrap:anywhere]">
                          {text}
                        </p>
                      ) : null;
                    })()}
                    {m.body?.includes(RENEWAL_ACTION) && (
                      <div className="my-3 flex flex-wrap justify-center gap-2">
                        <Button asChild size="sm"><Link to="/renovar-servidor">Renovar meu servidor</Link></Button>
                        <Button asChild size="sm" variant="outline"><Link to="/planos">Adquirir uma licença</Link></Button>
                        <Button asChild size="sm" variant="ghost"><Link to="/tutoriais">Tutoriais</Link></Button>
                      </div>
                    )}
                    {m.body?.includes(TRAINING_ACTION) && (
                      <div className="my-3 flex flex-wrap justify-center gap-2">
                        <Button asChild size="sm"><Link to="/tutoriais">🎓 Central de Treinamento</Link></Button>
                        <Button asChild size="sm" variant="outline"><Link to="/primeiros-passos">Estou com dificuldade</Link></Button>
                      </div>
                    )}
                    {m.attachment_url && (
                      mediaKind(m.attachment_type, m.attachment_url) === "audio" ? (
                        <SupportAudioMessage key={draftKey + ":" + m.id} url={m.attachment_url} />
                      ) : (
                        <div data-sensitive><Attachment url={m.attachment_url} type={m.attachment_type} onZoom={setZoomUrl} /></div>
                      )
                    )}
                    <div
                      className={`flex items-center gap-1 text-[11px] tabular-nums opacity-70 ${
                        g.author === "system" ? "justify-center pt-1" : "justify-end"
                      } mt-1`}
                    >
                      <span>{hhmm(m.created_at)}</span>
                      {g.author === "me" &&
                        (m.read_at ? (
                          <span title={`Visto às ${hhmm(m.read_at)}`} className="flex items-center gap-0.5 text-sky-400">
                            <CheckCheck className="h-3.5 w-3.5" />
                            <span className="text-[9px] font-semibold">Visto</span>
                          </span>
                        ) : (
                          <span title="Enviado — ainda não visto" className="flex items-center gap-0.5">
                            <Check className="h-3.5 w-3.5" />
                            <span className="text-[9px]">Não visto</span>
                          </span>
                        ))}
                    </div>

                  </div>
                  );
                })}
              </div>
            </div>
          );
        })}

        {pending.map((p) => (
          <div key={p.clientId} className="flex flex-col items-end gap-1">
            <div
              className={`w-fit max-w-[88%] sm:max-w-[78%] rounded-2xl px-4 py-2.5 ${
                p.status === "failed"
                  ? "bg-destructive/10 border border-destructive/50"
                  : "bg-primary/60 text-primary-foreground"
              }`}
            >
              {p.body && <p className="text-base whitespace-pre-wrap break-words [overflow-wrap:anywhere]">{p.body}</p>}
              {p.previewUrl && (
                <div data-sensitive>
                <img
                  src={p.previewUrl}
                  alt="pré-visualização do anexo"
                  className="mt-2 max-h-48 rounded-lg object-contain opacity-80"
                />
                </div>
              )}
              {!p.previewUrl && p.attachmentName && (
                <div className="mt-1 flex items-center gap-2 text-xs opacity-90">
                  <Paperclip className="h-3 w-3" />
                  <span className="max-w-[200px] truncate">{p.attachmentName}</span>
                </div>
              )}
              <div className="mt-1 flex items-center justify-end gap-1 text-[10px] font-mono uppercase opacity-80">
                {p.status === "failed" ? (
                  <>
                    <AlertCircle className="h-3 w-3" /> Não enviada
                  </>
                ) : (
                  <>
                    <Clock className="h-3 w-3 animate-pulse" /> Enviando
                  </>
                )}
              </div>
            </div>
            {p.status === "failed" && (
              <div className="flex items-center gap-2">
                <span className="text-[10px] text-destructive max-w-[240px] truncate">{p.error}</span>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-6 text-[10px] gap-1"
                  onClick={() => void handleSend(p.attachmentPath, p.attachmentType, p.clientId)}
                >
                  <RotateCw className="h-3 w-3" /> Reenviar
                </Button>
              </div>
            )}
          </div>
        ))}
        {peerTyping && (
          <div className="flex items-center gap-2 px-1 py-1 animate-in fade-in duration-200" aria-live="polite">
            <div className="flex items-center gap-1 rounded-2xl rounded-bl-sm border border-border/50 bg-muted/40 px-3 py-2">
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.3s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary [animation-delay:-0.15s]" />
              <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-primary" />
            </div>
            <span className="text-[11px] text-muted-foreground">{peerTyping} está digitando…</span>
          </div>
        )}
      </div>

      {(!atBottom || unseen > 0) && (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          className="absolute bottom-24 right-4 h-8 gap-1 rounded-full shadow-lg text-[11px]"
          onClick={() => scrollToBottom()}
        >
          <ChevronDown className="h-3 w-3" />
          {unseen > 0 ? `${unseen} nova(s)` : "Ir para o fim"}
        </Button>
      )}

      {replyTo && (
        <div className="flex items-start gap-2 border-t border-border/40 bg-muted/30 px-3 py-2 sm:px-4">
          <Reply className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <p className="font-mono text-[9px] uppercase tracking-widest text-muted-foreground">
              Respondendo
            </p>
            <p className="truncate text-xs">{replyTo.body || "Anexo"}</p>
          </div>
          <button
            type="button"
            aria-label="Cancelar resposta"
            onClick={() => setReplyTo(null)}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <form
        className="p-3 sm:p-4 border-t border-border/40 bg-background/20"
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
      >
        {isAdmin && (composerLocked || canTakeover) && (
          <div
            className={cn(
              "mb-2 flex flex-wrap items-center gap-2 rounded-md border px-3 py-2 text-xs",
              composerLocked
                ? "border-amber-500/30 bg-amber-500/10 text-amber-500"
                : "border-neon/40 bg-neon/10 text-neon",
            )}
          >
            {composerLocked ? (
              <Clock className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            )}
            <span className="min-w-0 flex-1 leading-snug">
              {composerLocked ? (
                <>
                  Atendimento com <strong>{ownerName}</strong>. Você poderá assumir se o cliente
                  estiver aguardando e {ownerName} não responder em alguns minutos.
                </>
              ) : (
                <>
                  O cliente está aguardando e <strong>{ownerName}</strong> não respondeu. Você já
                  pode assumir este atendimento.
                </>
              )}
            </span>
            {onAssume && (
              <Button
                type="button"
                size="sm"
                disabled={composerLocked || assuming}
                onClick={() => onAssume()}
                className="h-7 gap-1.5 rounded-none border-0 bg-neon px-2.5 font-mono text-[10px] uppercase tracking-wider text-neon-foreground hover:bg-neon/80 disabled:opacity-50"
              >
                {assuming ? <Loader2 className="h-3 w-3 animate-spin" /> : <ShieldCheck className="h-3 w-3" />}
                Assumir
              </Button>
            )}
          </div>
        )}
        {(composerExtras || isAdmin) && !notOwner && isMobile && (
          <button
            type="button"
            onClick={() => setComposerToolsOpen((v) => !v)}
            className="mb-2 inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted-foreground hover:text-foreground"
            aria-expanded={composerToolsOpen}
          >
            <ChevronDown className={cn("h-3 w-3 transition-transform", composerToolsOpen && "rotate-180")} />
            {composerToolsOpen ? "Ocultar ferramentas" : "Respostas rápidas e IA"}
          </button>
        )}
        {(composerExtras || isAdmin) && !notOwner && (!isMobile || composerToolsOpen) && (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            {composerExtras}
            {isAdmin && (
              <ToolbarGroup label="Respostas rápidas">
                <ToolbarLabel className="px-2.5">Respostas rápidas</ToolbarLabel>
                {QUICK_REPLIES.map((q) => (
                  <Button
                    key={q.label}
                    type="button"
                    size="sm"
                    variant="ghost"
                    className={toolbarItem}
                    onClick={() =>
                      setBody((prev) => (prev.trim() ? prev.replace(/\s*$/, "") + "\n\n" + q.build() : q.build()))
                    }
                  >
                    <MessageSquarePlus className="h-3 w-3" /> {q.label}
                  </Button>
                ))}
              </ToolbarGroup>
            )}
            {isAdmin && (
              <ToolbarGroup label="Novo cliente">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 rounded-none border border-emerald-500/30 bg-emerald-500/10 px-2.5 font-mono text-[10px] uppercase tracking-wider text-emerald-400 hover:bg-emerald-500/20"
                  title="Inserir a mensagem com o link do grupo de clientes para enviar ao cliente novo"
                  onClick={() =>
                    setBody((prev) => (prev.trim() ? prev.replace(/\s*$/, "") + "\n\n" + whatsappGroupWelcome() : whatsappGroupWelcome()))
                  }
                >
                  <Send className="h-3 w-3" /> Grupo de clientes
                </Button>
              </ToolbarGroup>
            )}
            {isAdmin && (
              <>
              <ToolbarGroup label="Sugerir resposta com IA">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={suggesting || refining !== null}
                  onClick={() => void handleSuggest()}
                  className={toolbarItem}
                  title="Gera uma resposta a partir da conversa para você revisar antes de enviar"
                >
                  {suggesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Sparkles className="h-3 w-3" />}
                  Sugerir resposta
                </Button>
              </ToolbarGroup>
              <ToolbarGroup className="ml-auto" label="Reformular com IA">
                <ToolbarLabel className="px-2.5">Reformular com IA</ToolbarLabel>
                {REFINE_TONES.map((t) => (
                  <Button
                    key={t.tone}
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={!body.trim() || refining !== null || suggesting}
                    onClick={() => handleRefine(t.tone)}
                    className={toolbarItem}
                  >
                    {refining === t.tone ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Wand2 className="h-3 w-3" />
                    )}
                    {t.label}
                  </Button>
                ))}
                {preRefine && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={refining !== null}
                    onClick={() => {
                      setBody(preRefine);
                      setPreRefine(null);
                    }}
                    className={toolbarItem}
                  >
                    <Undo2 className="h-3 w-3" /> Desfazer
                  </Button>
                )}
              </ToolbarGroup>
              </>
            )}
          </div>
        )}
        <div className="flex items-end gap-2">
          <input
            type="file"
            ref={fileRef}
            hidden
            accept="image/*,video/*,audio/*,.pdf,.txt,.log,.zip"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void uploadAndSend(file);
            }}
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={uploading || notOwner}
            aria-label="Anexar arquivo"
            onClick={() => fileRef.current?.click()}
          >
            {uploading ? <Loader2 className="animate-spin h-4 w-4" /> : <Paperclip className="h-4 w-4" />}
          </Button>
          <SupportVoiceRecorder key={draftKey} disabled={uploading || notOwner} onSend={(file) => uploadAndSend(file, true)} />
          <div className="flex-1 min-w-0 relative">
          <Textarea
            ref={textRef}
            aria-label="Mensagem para o suporte"
            value={body}
            disabled={notOwner}
            maxLength={MAX_BODY}
            onChange={(e) => { bodyRef.current = e.target.value.slice(0, MAX_BODY); setBody(bodyRef.current); notifyTyping(); }}
            onPaste={(e) => {
              const file = Array.from(e.clipboardData?.files ?? [])[0];
              if (file) {
                e.preventDefault();
                void uploadAndSend(file);
              }
            }}
            onFocus={() => { if (isMobile) window.setTimeout(() => scrollToBottom(), 250); }}
            onKeyDown={(e) => {
              // Esc cancela a resposta (reply) em andamento.
              if (e.key === "Escape" && replyTo) {
                e.preventDefault();
                setReplyTo(null);
                return;
              }
              // No celular, Enter quebra linha (envio só pelo botão) — evita
              // mandar mensagem sem querer com o teclado do telefone.
              // isComposing: teclados com acento/IME não podem enviar no meio da palavra.
              if (e.key === "Enter" && !e.shiftKey && !isMobile && !(e.nativeEvent as any).isComposing) {
                e.preventDefault();
                if (body.trim()) handleSend();
              }

            }}
            rows={1}
            placeholder={composerLocked ? `Assumido por ${ownerName}` : canTakeover ? "Clique em Assumir para responder" : "Escreva sua mensagem…"}
            className="w-full min-h-[44px] max-h-[200px] resize-none overflow-y-auto bg-background/40 text-sm leading-relaxed disabled:cursor-not-allowed disabled:opacity-60"
          />
          {body.length > MAX_BODY - 500 && (
            <span
              className={`pointer-events-none absolute bottom-1.5 right-2 font-mono text-[10px] ${
                body.length >= MAX_BODY ? "text-destructive" : "text-muted-foreground"
              }`}
            >
              {body.length}/{MAX_BODY}
            </span>
          )}
          </div>

          <Button type="submit" size="icon" aria-label="Enviar mensagem" disabled={!body.trim() || uploading || notOwner}>
            <Send className="h-4 w-4" />
          </Button>
        </div>
      </form>

      {zoomUrl && typeof document !== "undefined" &&
        createPortal(
          <div
            className="fixed inset-0 z-[200] flex flex-col items-center justify-center bg-black/95 p-4"
            style={{ height: "100dvh", width: "100vw" }}
            role="dialog"
            aria-modal="true"
            aria-label="Visualização ampliada do anexo"
            onClick={() => setZoomUrl(null)}
          >
            <div data-sensitive className="relative flex max-h-[82dvh] w-full max-w-[min(92vw,1200px)] items-center justify-center">
              <img
                src={zoomUrl}
                alt="anexo ampliado"
                className="max-h-[82dvh] max-w-full rounded-lg object-contain select-none shadow-2xl"
                onClick={(e) => e.stopPropagation()}
              />
            </div>
            <Button
              type="button"
              size="icon"
              variant="secondary"
              aria-label="Fechar imagem"
              className="absolute right-4 top-4 h-10 w-10 rounded-full shadow-lg"
              onClick={() => setZoomUrl(null)}
            >
              <X className="h-4 w-4" />
            </Button>
            <a
              href={zoomUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="absolute bottom-5 left-1/2 -translate-x-1/2 rounded-full bg-background/90 px-4 py-1.5 text-xs shadow-lg backdrop-blur-sm"
            >
              Abrir em nova aba
            </a>
          </div>,
          document.body,
        )}
    </div>
  );
}
