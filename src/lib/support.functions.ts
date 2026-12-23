import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { SUPPORT_CATEGORIES } from "@/lib/support-categories";
import { trackSchemaFailure } from "./tutorials.functions";
import { canOpenSupportUpload } from "./support-upload-access";

export type SupportSender = {
  id: string;
  name: string;
  avatar: string | null;
  role: "admin" | "support" | "moderator" | "staff";
  roleLabel: string;
};

const ROLE_LABELS: Record<string, string> = {
  admin: "Administrador",
  support: "Moderador", // DB "support" = Moderador
  moderator: "Suporte", // DB "moderator" = Suporte
  staff: "Equipe Shadow",
};

/**
 * Checagem de equipe à prova de falha. A RPC `is_staff` pode falhar no worker
 * (cache de schema desatualizado) e devolver vazio mesmo para admin — nesse
 * caso confirmamos o cargo pela fonte administrativa via resolveRoles, o mesmo
 * padrão usado no envio de mensagens. Sem isso, o admin era tratado como
 * cliente e recebia "Acesso negado a esta conversa" ao enviar anexos.
 */
async function checkStaff(context: { supabase: any; userId: string }): Promise<boolean> {
  try {
    const { data, error } = await context.supabase.rpc("is_staff", { _user_id: context.userId });
    if (!error && data) return true;
  } catch {
    // cai no fallback abaixo
  }
  const { resolveRoles } = await import("@/lib/roles.server");
  return (await resolveRoles(context)).isStaff;
}

/**
 * Carrega nome, foto e cargo de cada atendente que aparece na conversa,
 * para o cliente saber exatamente com quem está falando.
 */
async function loadSupportSenders(
  ids: (string | null)[],
): Promise<Record<string, SupportSender>> {
  const unique = Array.from(new Set(ids.filter((v): v is string => !!v)));
  const out: Record<string, SupportSender> = {};
  if (unique.length === 0) return out;

  const { getSupabaseAdminSafe } = await import("./supabase-admin.server");
  const client = await getSupabaseAdminSafe();
  if (!client) return out;

  try {
    const [{ data: profiles }, { data: roles }] = await Promise.all([
      client
        .from("profiles")
        .select("id, display_name, full_name, email, avatar_url, metadata")
        .in("id", unique),
      client.from("user_roles").select("user_id, role").in("user_id", unique),
    ]);

    const roleByUser = new Map<string, string>();
    for (const r of roles ?? []) {
      const current = roleByUser.get(r.user_id);
      // admin tem precedência sobre os demais cargos
      if (!current || r.role === "admin") roleByUser.set(r.user_id, String(r.role));
    }

    for (const id of unique) {
      const p: any = (profiles ?? []).find((x: any) => x.id === id) ?? {};
      const meta: any = p.metadata ?? {};
      const rawRole = roleByUser.get(id);
      const role = (rawRole && rawRole in ROLE_LABELS ? rawRole : "staff") as SupportSender["role"];
      out[id] = {
        id,
        name:
          meta.nickname ||
          p.display_name ||
          p.full_name ||
          p.email?.split("@")[0] ||
          "Equipe Shadow",
        avatar: meta.avatar_url || p.avatar_url || null,
        role,
        roleLabel: ROLE_LABELS[role] ?? ROLE_LABELS['staff']!,
      };
    }

  } catch (error: any) {
    console.error("[Support] Falha ao carregar identidade da equipe:", error?.message ?? error);
  }

  return out;
}

/**
 * Retorna a thread aberta do usuário. Se a última thread estiver fechada
 * (status = 'closed'), cria uma nova automaticamente. Assim o cliente sempre
 * enxerga um "novo ticket" pronto para conversar após um atendimento encerrado.
 *
 * Vale para qualquer conta (inclusive staff): quem abre a aba de suporte
 * precisa conseguir escrever, senão o ticket fica "indisponível".
 */

export const getOrCreateThread = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Busca TODAS as threads ativas do usuário. Se por algum motivo existir mais
    // de uma (corrida, índice ausente em algum ambiente, retry do cliente), elas
    // são fundidas em um único atendimento — nunca criamos um ticket novo sem
    // ter certeza de que a leitura funcionou.
    const fetchActive = async (client: any) => client
      .from("support_threads")
      .select("*")
      .eq("user_id", context.userId)
      .neq("status", "closed")
      .order("created_at", { ascending: true });

    let { data: active, error: existingError } = await fetchActive(context.supabase);

    // Qualquer falha de leitura (RLS, cache de schema, rede) cai para o túnel
    // admin. Sem isso, um erro silencioso virava "criar mais um ticket".
    if (existingError) {
      console.warn("[getOrCreateThread] Leitura via cliente falhou:", existingError.code, existingError.message);
      await trackSchemaFailure(existingError, "getOrCreateThread", false, { stage: "check_existing_client" }, context.userId);
      const adminResult = await fetchActive(supabaseAdmin);
      if (adminResult.error) {
        // Não sabemos se o usuário já tem atendimento aberto: abortar é melhor
        // do que duplicar o ticket.
        throw adminResult.error;
      }
      active = adminResult.data;
      await trackSchemaFailure(existingError, "getOrCreateThread", true, { stage: "check_existing_admin_success" }, context.userId);
    }

    const list = (active ?? []) as any[];
    if (list.length > 0) {
      const survivor = list[0];
      const extras = list.slice(1);
      if (extras.length) {
        const extraIds = extras.map((t) => t.id);
        console.warn(`[getOrCreateThread] Fundindo ${extraIds.length} tickets duplicados no ${survivor.id}`);
        // Move as mensagens e encerra as duplicatas para o suporte ver uma conversa só.
        const { error: moveErr } = await supabaseAdmin
          .from("support_messages")
          .update({ thread_id: survivor.id })
          .in("thread_id", extraIds);
        if (moveErr) console.error("[getOrCreateThread] Falha ao mover mensagens:", moveErr.message);
        const { error: closeErr } = await supabaseAdmin
          .from("support_threads")
          .update({ status: "closed", closed_at: new Date().toISOString(), unread_by_staff: 0, unread_by_customer: 0 })
          .in("id", extraIds);
        if (closeErr) console.error("[getOrCreateThread] Falha ao encerrar duplicatas:", closeErr.message);
      }
      return survivor;
    }

    const threadPayload = {
      user_id: context.userId,
      subject: "Suporte Shadow",
      status: "open",
      category: "outro",
      priority: "normal"
    };
    
    async function doCreate(client: any, p: any) {
      return client.from("support_threads").insert(p).select("*").maybeSingle();
    }

    // Tenta criar via Admin diretamente para maior estabilidade em escritas críticas de sistema
    let { data, error } = await doCreate(supabaseAdmin, threadPayload);
    
    // Fallback para colunas novas (category/priority) se o cache falhar mesmo no Admin
    if (error && (error as any).code === "PGRST204") {
      const { category, priority, ...fallback } = threadPayload;
      const retry = await doCreate(supabaseAdmin, fallback);
      data = retry.data;
      error = retry.error;
    }

    // Duas chamadas simultâneas (ex.: StrictMode/HMR) podem tentar abrir o
    // mesmo atendimento. O índice do banco preserva apenas uma thread ativa;
    // nesse caso devolvemos a que venceu a corrida.
    if (error && (error as any).code === "23505") {
      const winner = await fetchActive(supabaseAdmin);
      if (winner.error) throw winner.error;
      if (winner.data?.length) return winner.data[0];
    }

    if (error) {
      await trackSchemaFailure(error, "getOrCreateThread", false, { stage: "final_creation_fail" }, context.userId);
      throw error;
    }
    
    if (!data) throw new Error("Não foi possível abrir o atendimento");
    return data;
  });


/**
 * Lista threads do próprio usuário (histórico) para permitir consultar
 * atendimentos passados encerrados.
 */
export const listMyThreads = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("support_threads")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    
    if (error && (error.code === 'PGRST108' || error.message?.includes('schema cache'))) {
      await trackSchemaFailure(error, "listMyThreads", false, { stage: "initial_fetch" }, context.userId);
      const { data: adminData, error: adminError } = await (await import("@/integrations/supabase/client.server")).supabaseAdmin
        .from("support_threads")
        .select("*")
        .eq("user_id", context.userId)
        .order("created_at", { ascending: false })
        .limit(50);
      
      if (!adminError) {
        await trackSchemaFailure(error, "listMyThreads", true, { stage: "retry_success" }, context.userId);
        return adminData ?? [];
      }
    }

    if (error) throw error;
    return data ?? [];
  });

/**
 * Lista mensagens de forma paginada (mais recentes primeiro no banco,
 * devolvidas em ordem cronológica). Use `before` (created_at ISO da mensagem
 * mais antiga já carregada) para buscar o histórico anterior.
 */
export const listMessages = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .validator((i: any) => {
    return z.object({
      threadId: z.string().uuid(),
      limit: z.number().int().min(5).max(100).optional(),
      before: z.string().optional(),
    }).parse(i);
  })
  .handler(async ({ data, context }) => {
    const limit = data.limit ?? 30;
    const fetchMessages = async (client: any) => {
      let q = client
        .from("support_messages")
        .select("*")
        .eq("thread_id", data.threadId)
        .order("created_at", { ascending: false })
        .limit(limit + 1);
      if (data.before) q = q.lt("created_at", data.before);
      return q;
    };

    let { data: rows, error } = await fetchMessages(context.supabase);

    if (error && (error.code === 'PGRST108' || error.message?.includes('schema cache'))) {
      await trackSchemaFailure(error, "listMessages", false, { stage: "initial_fetch" }, context.userId);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      // Plano B com acesso total: só para o dono do ticket ou a equipe.
      const { data: th } = await supabaseAdmin
        .from("support_threads").select("user_id").eq("id", data.threadId).maybeSingle();
      const staff = await checkStaff(context);
      if (!th || (th.user_id !== context.userId && !staff)) throw new Error("Conversa não encontrada.");
      const adminResult = await fetchMessages(supabaseAdmin);
      rows = adminResult.data;
      error = adminResult.error;
      if (!error) {
        await trackSchemaFailure(error, "listMessages", true, { stage: "retry_success" }, context.userId);
      }
    }

    if (error) throw error;
    const { normalizeSupportMessages } = await import("./support-message");
    const list = normalizeSupportMessages(rows, data.threadId);
    const hasMore = list.length > limit;
    const page = hasMore ? list.slice(0, limit) : list;
    const ordered = page.reverse();

    // Links assinados vencem; geramos um link novo a cada carregamento para o
    // anexo antigo continuar abrindo normalmente.
    const {
      SUPPORT_MEDIA_BUCKET,
      SUPPORT_MEDIA_SIGNED_TTL,
      extractSupportMediaPath,
    } = await import("./support-media");
    const paths = Array.from(
      new Set(
        ordered
          .map((m) => extractSupportMediaPath(m.attachment_url))
          .filter((p): p is string => !!p),
      ),
    );
    if (paths.length > 0) {
      try {
        const { createDownloads } = await import("@/lib/storage-gateway.server");
        const signed = await createDownloads(SUPPORT_MEDIA_BUCKET, paths, SUPPORT_MEDIA_SIGNED_TTL);
        const byPath = new Map<string, string>(Object.entries(signed));
        for (const m of ordered) {
          const p = extractSupportMediaPath(m.attachment_url);
          const fresh = p ? byPath.get(p) : undefined;
          if (fresh) m.attachment_url = fresh;
        }
      } catch {
        // Se a assinatura falhar, mantemos o link original (pode ainda estar válido).
      }
    }

    // Identidade de quem atendeu: o cliente precisa saber com quem está falando.
    const senders = await loadSupportSenders(ordered.map((m) => (m.is_admin ? m.sender_id : null)));

    return { messages: ordered, hasMore, senders };

  });


/**
 * Marca a thread como lida pelo cliente (zera unread_by_customer).
 */
export const markThreadReadByCustomer = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: any) => {
    return z.object({ threadId: z.string().uuid() }).parse(i);
  })
  .handler(async ({ data, context }) => {
    console.log(`[Support] Marking thread ${data.threadId} as read by customer ${context.userId}`);
    
    const { error } = await context.supabase
      .from("support_threads")
      .update({ unread_by_customer: 0 })
      .eq("id", data.threadId)
      .eq("user_id", context.userId);

    if (error) {
      console.error(`[Support] Failed to mark thread ${data.threadId} as read:`, error);
      
      if (error.code === 'PGRST108' || error.message?.includes('schema cache')) {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        console.warn("[Support] Schema cache error in markRead, retrying via admin tunnel...");
        const { error: fallbackError } = await supabaseAdmin
          .from("support_threads")
          .update({ unread_by_customer: 0 })
          .eq("id", data.threadId)
          .eq("user_id", context.userId);
        if (fallbackError) throw new Error("Não foi possível marcar a conversa como lida.");
      } else {
        throw new Error("Não foi possível marcar a conversa como lida.");
      }
    }
    
    return { ok: true };
  });

/**
 * Marca como vistas as mensagens do OUTRO lado da conversa (cliente vê as do
 * suporte; equipe vê as do cliente) e zera o contador de não lidas correspondente.
 */
export const markSupportMessagesSeen = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: any) => z.object({ threadId: z.string().uuid() }).parse(i))
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: thread } = await supabaseAdmin
      .from("support_threads").select("id,user_id").eq("id", data.threadId).maybeSingle();
    if (!thread) return { ok: false };
    const isOwner = thread.user_id === context.userId;
    let staff = false;
    if (!isOwner) {
      staff = await checkStaff(context);
      if (!staff) throw new Error("Acesso negado");
    }
    const now = new Date().toISOString();
    const q = (supabaseAdmin.from("support_messages") as any)
      .update({ read_at: now })
      .eq("thread_id", data.threadId)
      .is("read_at", null)
      .eq("is_system", false);
    // Dono vê mensagens da equipe; equipe vê mensagens do cliente.
    const { error } = isOwner ? await q.eq("is_admin", true) : await q.eq("is_admin", false);
    if (error) console.error("[Support] markSeen:", error.message);
    await supabaseAdmin.from("support_threads")
      .update(isOwner ? { unread_by_customer: 0 } : { unread_by_staff: 0 })
      .eq("id", data.threadId);
    return { ok: true };
  });

export const sendMessage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: any) => {
    return z.object({
      threadId: z.string().uuid(),
      body: z.string().trim().min(1).max(4000).optional(),
      attachmentPath: z.string().min(1).max(512).optional(),
      attachmentType: z.string().max(100).optional(),
      replyToId: z.string().uuid().optional().nullable(),
      clientId: z.string().uuid().optional(),
    }).refine((v) => !!v.body || !!v.attachmentPath, { message: "Mensagem vazia" }).parse(i);
  })
  .handler(async ({ data, context }) => {
    const { resolveRoles } = await import("@/lib/roles.server");
    const { isStaff, isAdmin: isAdminRole, isModerator, isSupport } = await resolveRoles(context);

    // Carrega identidade do atendente para gravar diretamente na mensagem.
    // Assim o cliente vê nome/foto/cargo mesmo sem permissões em profiles/user_roles.
    let staffIdentity: { name: string | null; role: string | null; avatar: string | null } = {
      name: null,
      role: null,
      avatar: null,
    };
    if (isStaff) {
      const [{ data: myProfile }, { data: myRoles }] = await Promise.all([
        context.supabase.from("profiles").select("display_name, full_name, email, avatar_url, metadata").eq("id", context.userId).maybeSingle(),
        context.supabase.from("user_roles").select("role").eq("user_id", context.userId),
      ]);
      const meta: any = (myProfile as any)?.metadata ?? {};
      // O cargo precisa aparecer sempre. Se a leitura direta de user_roles for
      // bloqueada por RLS, usamos o cargo já resolvido pelas RPCs.
      const resolvedRole = isAdminRole ? "admin" : isModerator ? "moderator" : isSupport ? "support" : "staff";
      const rawRole =
        (myRoles ?? []).find((r: any) => r.role === "admin")?.role ??
        (myRoles?.[0] as any)?.role ??
        resolvedRole;
      staffIdentity = {
        name: meta.nickname || (myProfile as any)?.display_name || (myProfile as any)?.full_name || (myProfile as any)?.email?.split("@")[0] || null,
        role: rawRole || null,
        avatar: meta.avatar_url || (myProfile as any)?.avatar_url || null,
      };
    }

    // Load thread once; validate access and closed-state.
    const fetchThread = async (client: any) => client
      .from("support_threads")
      .select("id, user_id, status, assigned_to, assigned_name, assigned_at, last_customer_message_at, last_staff_message_at")
      .eq("id", data.threadId)
      .maybeSingle();

    let { data: thread, error: tErr } = await fetchThread(context.supabase);
    
    if (tErr && (tErr.code === 'PGRST108' || tErr.message?.includes('schema cache'))) {
      await trackSchemaFailure(tErr, "sendMessage", false, { stage: "fetch_thread" }, context.userId);
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const adminResult = await fetchThread(supabaseAdmin);
      thread = adminResult.data;
      const error = adminResult.error;
      if (!error) {
        await trackSchemaFailure(tErr, "sendMessage", true, { stage: "retry_fetch_thread_success" }, context.userId);
      }
    }

    if (tErr && !thread) throw tErr;
    if (!thread) throw new Error("Conversa não encontrada");

    // Non-staff can only post in their own non-closed thread.
    let effectiveThreadId = data.threadId;
    if (!isStaff) {
      // For clients, ensure they are sending to their own thread
      if (thread.user_id !== context.userId) throw new Error("Acesso negado a esta conversa");
      
      // Auto-reopen logic if thread was closed
      if (thread.status === "closed") {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        // Se o cliente já tem um atendimento ativo, reaproveita em vez de abrir outro.
        const { data: activeExisting } = await supabaseAdmin
          .from("support_threads")
          .select("id")
          .eq("user_id", context.userId)
          .neq("status", "closed")
          .order("created_at", { ascending: true })
          .limit(1)
          .maybeSingle();

        if (activeExisting?.id) {
          effectiveThreadId = activeExisting.id;
        } else {
          const ntPayload = {
            user_id: context.userId,
            subject: "Suporte Shadow",
            status: "open",
            category: "outro",
            priority: "normal"
          };

          async function doCreate(p: any) {
            const result = await supabaseAdmin.from("support_threads").insert(p).select("id").maybeSingle();
            if (result.error) console.error("[support.functions] Thread creation error:", result.error);
            return result;
          }

          let { data: nt, error: nErr } = await doCreate(ntPayload);

          if (nErr && (nErr as any).code === "PGRST204") {
            const { category, priority, ...fallback } = ntPayload;
            const retry = await doCreate(fallback);
            nt = retry.data;
            nErr = retry.error;
          }

          if (nErr && (nErr as any).code === "23505") {
            const winner = await supabaseAdmin
              .from("support_threads")
              .select("id")
              .eq("user_id", context.userId)
              .neq("status", "closed")
              .order("created_at", { ascending: true })
              .limit(1)
              .maybeSingle();
            nt = winner.data;
            nErr = winner.error;
          }

          if (nErr || !nt) throw nErr || new Error("Falha ao criar atendimento");
          effectiveThreadId = nt.id;
        }
      }
    }


    // Posse do atendimento: quem assume vira dono e só ele responde. Outro
    // atendente só entra se o cliente estiver aguardando e o dono sumir por
    // alguns minutos; admin intervém sempre. Trava no servidor (não só na UI).
    let takeoverTo: string | null = null;
    if (isStaff) {
      const { evaluateTicketPost } = await import("./ticket-ownership");
      const decision = evaluateTicketPost(
        {
          assignedTo: (thread as any).assigned_to ?? null,
          assignedName: (thread as any).assigned_name ?? null,
          assignedAt: (thread as any).assigned_at ?? null,
          lastCustomerAt: (thread as any).last_customer_message_at ?? null,
          lastStaffAt: (thread as any).last_staff_message_at ?? null,
        },
        { userId: context.userId, isAdmin: isAdminRole },
        Date.now(),
      );
      if (!decision.allowed) throw new Error(decision.reason);
      if (decision.takeover && (thread as any).assigned_to !== context.userId) {
        takeoverTo = context.userId;
      }
    }

    let url: string | null = null;
    if (data.attachmentPath) {
      const { canAttachSupportMedia } = await import("./support-attachment-access");
      if (!canAttachSupportMedia(data.attachmentPath, data.threadId, context.userId, isStaff)) {
        throw new Error("Anexo não pertence a esta conversa.");
      }
      const { createDownload } = await import("@/lib/storage-gateway.server");
      url = await createDownload("support-media", data.attachmentPath, 60 * 60 * 24 * 7);
    }

    // Idempotência: se o cliente reenviar a mesma operação (resposta perdida,
    // retry automático ao voltar a internet), devolvemos a mensagem já gravada
    // em vez de inserir uma duplicata.
    if (data.clientId) {
      const { data: existing } = await context.supabase
        .from("support_messages")
        .select("*")
        .eq("sender_id", context.userId)
        .eq("client_id", data.clientId)
        .maybeSingle();
      if (existing) {
        const { normalizeSupportMessage } = await import("./support-message");
        return normalizeSupportMessage(existing, (existing as any).thread_id ?? effectiveThreadId);
      }
    }

    // Build payload dynamically to avoid schema cache issues with reply_to_id
    const payload: any = {
      thread_id: effectiveThreadId,
      sender_id: context.userId,
      is_admin: isStaff,
      body: data.body ?? null,
      attachment_url: url,
      attachment_type: data.attachmentType ?? null,
      ...(data.clientId ? { client_id: data.clientId } : {}),
      ...(isStaff
        ? {
            sender_name: staffIdentity.name,
            sender_role: staffIdentity.role,
            sender_avatar_url: staffIdentity.avatar,
          }
        : {}),
    };

    // Only add reply_to_id if it's explicitly provided
    if (data.replyToId) {
      payload.reply_to_id = data.replyToId;
    }

    async function doInsert(p: any) {
      const result = await context.supabase.from("support_messages").insert(p).select("*").maybeSingle();
      if (result.error) console.error("[support.functions] Message insertion error:", result.error);
      return result;
    }

    let { data: msg, error } = await doInsert(payload);

    // Fallback: se o cache de schema do PostgREST estiver desatualizado ou a
    // coluna opcional reply_to_id não existir, reenvia sem ela.
    const replyColMissing = (e: any) =>
      e && (e.code === "PGRST204" || e.code === "42703" || String(e.message ?? "").includes("reply_to_id"));
    if (replyColMissing(error) && payload.reply_to_id) {
      console.warn("[sendMessage] reply_to_id indisponível, reenviando sem citação...");
      const { reply_to_id, ...fallback } = payload;
      const retry = await doInsert(fallback);
      msg = retry.data;
      error = retry.error;
    }

    // Corrida de idempotência: outro retry gravou primeiro — devolve a linha
    // existente em vez de falhar ou duplicar.
    if (error?.code === "23505" && data.clientId) {
      const { data: existing } = await context.supabase
        .from("support_messages")
        .select("*")
        .eq("sender_id", context.userId)
        .eq("client_id", data.clientId)
        .maybeSingle();
      if (existing) {
        const { normalizeSupportMessage } = await import("./support-message");
        return normalizeSupportMessage(existing, (existing as any).thread_id ?? effectiveThreadId);
      }
    }

    if (error) {
      console.error("[sendMessage] Insertion failed after fallback:", error);
      if (error.code === 'PGRST108' || error.message?.includes('schema cache')) {
         await trackSchemaFailure(error, "sendMessage", false, { stage: "insertion_fail" }, context.userId);
      }
      // Último recurso: insert mínimo só quando NÃO há anexo. Com anexo,
      // transformar o envio em texto anunciaria sucesso e perderia o arquivo —
      // nesse caso o erro sobe e o cliente pode tentar de novo.
      if (data.attachmentPath) throw error;
      const minimalPayload = {
        thread_id: effectiveThreadId,
        sender_id: context.userId,
        is_admin: isStaff,
        body: data.body ?? "Mensagem enviada",
        ...(data.clientId ? { client_id: data.clientId } : {}),
      };
      const { data: final, error: finalErr } = await context.supabase.from("support_messages").insert(minimalPayload).select("*").maybeSingle();
      if (finalErr) throw finalErr;
      msg = final;
    }
    
    // Se este envio assumiu o ticket (estava livre, era admin, ou o dono sumiu),
    // grava o novo responsável. Best-effort: a mensagem já foi enviada.
    if (takeoverTo && msg) {
      try {
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        await supabaseAdmin
          .from("support_threads")
          .update({ assigned_to: takeoverTo, assigned_name: staffIdentity.name, assigned_at: new Date().toISOString() })
          .eq("id", effectiveThreadId);
      } catch (e) {
        console.error("[sendMessage] takeover reassign falhou:", e);
      }
    }

    // Aprendizado: a resposta humana da equipe ensina o robô a resolver casos parecidos.
    if (isStaff && data.body && msg) {
      const { learnFromStaffReply } = await import("./support-learning.server");
      learnFromStaffReply(effectiveThreadId, context.userId, data.body, (msg as any).id).catch((e) =>
        console.error("[support-learning] background failed:", e),
      );
    }

    // Deterministic renewal guidance must complete before the Worker returns.
    const { isServerRenewalRequest } = await import("./support-renewal-rules");
    const renewalRequest = !isStaff && !!data.body && isServerRenewalRequest(data.body);
    if (renewalRequest) {
      const { triggerSupportAI } = await import("./support-ai.server");
      await triggerSupportAI(effectiveThreadId, context.userId, data.body ?? "").catch(() => undefined);
    }

    // Inicia análise por IA se não for staff e a mensagem contiver gatilhos de erro de login
    if (!isStaff && data.body && !renewalRequest) {
      const { triggerSupportAI } = await import("./support-ai.server");
      // Rodamos em background sem dar await para não travar a resposta do usuário
      triggerSupportAI(effectiveThreadId, context.userId, data.body).catch(e => {
        console.error("[support-ai] background trigger failed:", e);
      });

      // Política de conduta do teste grátis (revenda / instalação em terceiros)
      const { enforceTrialConduct } = await import("./trial-misconduct.server");
      enforceTrialConduct({
        threadId: effectiveThreadId,
        userId: context.userId,
        message: data.body,
      }).catch(e => {
        console.error("[trial-conduct] background check failed:", e);
      });
    }

    const { normalizeSupportMessage } = await import("./support-message");
    return normalizeSupportMessage(msg, effectiveThreadId);

  });

/**
 * Define a categoria (assunto) do atendimento do próprio cliente.
 * Categorias válidas são fixas para evitar entrada livre no banco.
 */
export const setThreadCategory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: any) => {
    return z.object({
      threadId: z.string().uuid(),
      category: z.enum(SUPPORT_CATEGORIES as any),
      subject: z.string().trim().min(2).max(120).optional(),
    }).parse(i);
  })
  .handler(async ({ data, context }) => {
    const priority = data.category === "servidor" || data.category === "pagamento" ? "alta" : "normal";
    const patch = {
      category: data.category,
      priority,
      subject: data.subject ?? `Suporte — ${data.category}`,
    };

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    async function run(client: any, payload: { category?: string; priority?: string; subject?: string }) {
      return client
        .from("support_threads")
        .update(payload)
        .eq("id", data.threadId)
        .eq("user_id", context.userId)
        .select("*")
        .maybeSingle();
    }

    // Usa Admin para atualizar categorias/assuntos para evitar PGRST108/PGRST204 no cliente
    let { data: updated, error } = await run(supabaseAdmin, patch);

    // Fallback se a coluna ainda não for visível no admin (cache persistente do workerd)
    if (error && (error as any).code === "PGRST204") {
      const retry = await run(supabaseAdmin, { subject: patch.subject });
      updated = retry.data;
      error = retry.error;
    }

    if (error) {
      if (error.code === 'PGRST108' || error.message?.includes('schema cache')) {
         await trackSchemaFailure(error, "setThreadCategory", false, { stage: "admin_update_fail" }, context.userId);
      }
      throw error;
    }
    
    if (!updated) throw new Error("Conversa não encontrada");
    return updated;
  });

/**
 * Ticket de envio para anexos do suporte.
 *
 * Os arquivos podem viver no projeto secundário de armazenamento, então o
 * caminho e a URL assinada são gerados aqui no servidor.
 */
export const createSupportUploadUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) =>
    z
      .object({
        threadId: z.string().uuid(),
        filename: z.string().trim().min(1).max(200),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const safe = data.filename.replace(/[^\w.\-]+/g, "_").slice(-80);
    // O cargo é sempre confirmado no servidor: nunca depende de um campo do navegador.
    const isStaff = await checkStaff(context);
    let { data: thread, error: threadError } = await context.supabase
      .from('support_threads').select('id,user_id').eq('id', data.threadId).maybeSingle();
    // A RLS pode esconder a conversa do client da equipe; com o cargo já
    // confirmado no servidor, buscamos pela fonte administrativa.
    if ((threadError || !thread) && isStaff) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const retry = await supabaseAdmin
        .from('support_threads').select('id,user_id').eq('id', data.threadId).maybeSingle();
      thread = retry.data;
      threadError = retry.error;
    }
    if (threadError || !thread) throw new Error('Conversa não encontrada.');
    if (
      !canOpenSupportUpload({
        isStaff,
        threadOwnerId: thread.user_id,
        userId: context.userId,
      })
    )
      throw new Error('Acesso negado a esta conversa.');
    const prefix = isStaff ? `staff/${data.threadId}` : `${context.userId}/${data.threadId}`;
    const { createUpload } = await import("@/lib/storage-gateway.server");
    const up = await createUpload("support-media", `${prefix}/${Date.now()}-${safe}`);
    return { path: up.path, uploadUrl: up.uploadUrl, token: up.token };
  });

/** Tempo médio de resposta da equipe nas últimas horas (visível ao cliente). */
export const getSupportResponseStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async () => {
    const hours = 24;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const since = new Date(Date.now() - hours * 3600_000).toISOString();
    const { data, error } = await supabaseAdmin
      .from("support_messages")
      .select("thread_id, is_admin, is_system, created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: true })
      .limit(3000);
    if (error) return { hours, avgMinutes: null as number | null, samples: 0 };
    const waiting = new Map<string, number>();
    const deltas: number[] = [];
    for (const m of data ?? []) {
      if ((m as any).is_system) continue;
      const t = new Date((m as any).created_at).getTime();
      const tid = (m as any).thread_id as string;
      if ((m as any).is_admin) {
        const start = waiting.get(tid);
        if (start !== undefined) { deltas.push(t - start); waiting.delete(tid); }
      } else if (!waiting.has(tid)) waiting.set(tid, t);
    }
    if (!deltas.length) return { hours, avgMinutes: null, samples: 0 };
    const avg = deltas.reduce((a, b) => a + b, 0) / deltas.length / 60000;
    return { hours, avgMinutes: Math.max(1, Math.round(avg)), samples: deltas.length };
  });
