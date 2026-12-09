import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Ficha de resolução: o atendente preenche ao encerrar o ticket. Fecha a
 * conversa E grava um registro em support_resolutions, que vira "conquista
 * pessoal" do staff (contagem, conversões, total vendido) nas Métricas.
 *
 * O fechamento nunca é travado pela ficha: se o registro falhar, a conversa
 * ainda encerra e o erro é só logado.
 */
export const adminResolveThread = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((i: unknown) =>
    z
      .object({
        threadId: z.string().uuid(),
        question: z.string().trim().max(500).optional().default(""),
        solved: z.boolean(),
        becameCustomer: z.boolean().optional().default(false),
        amountBought: z.number().finite().min(0).max(1_000_000).nullable().optional(),
        paidAndAttached: z.boolean().optional().default(false),
      })
      .parse(i),
  )
  .handler(async ({ data, context }) => {
    const { assertStaff } = await import("@/lib/admin-helpers.server");
    await assertStaff(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: me } = await supabaseAdmin
      .from("profiles")
      .select("full_name,email")
      .eq("id", context.userId)
      .maybeSingle();
    const name = me?.full_name?.trim() || me?.email?.split("@")[0] || "Suporte";

    const { data: thread } = await supabaseAdmin
      .from("support_threads")
      .select("user_id,status")
      .eq("id", data.threadId)
      .maybeSingle();
    if (!thread) throw new Error("Conversa não encontrada.");

    // Idempotência: a ficha (conquista) só é gravada se ESTA chamada for a que
    // realmente encerra. Se o ticket já estava fechado (clique duplo, corrida,
    // outro atendente), não contamos de novo — mas não quebramos.
    const wasOpen = (thread as any).status !== "closed";
    if (!wasOpen) {
      return { ok: true, recorded: false, alreadyClosed: true };
    }

    // 1. Fecha a conversa (compare-and-set: só se ainda não estava fechada).
    const { data: closedRows, error: upErr } = await supabaseAdmin
      .from("support_threads")
      .update({
        status: "closed",
        closed_at: new Date().toISOString(),
        closed_by: context.userId,
        closed_by_name: name,
      })
      .eq("id", data.threadId)
      .neq("status", "closed")
      .select("id");
    if (upErr) throw new Error(`Não foi possível encerrar a conversa: ${upErr.message}`);
    // Alguém fechou entre a leitura e o update: não duplica a conquista.
    if (!closedRows || closedRows.length === 0) {
      return { ok: true, recorded: false, alreadyClosed: true };
    }

    // 2. Grava a ficha (conquista). Só considera valor quando virou cliente.
    const amount =
      data.becameCustomer && typeof data.amountBought === "number" ? data.amountBought : null;
    const { error: resErr } = await supabaseAdmin.from("support_resolutions").insert({
      thread_id: data.threadId,
      customer_id: (thread as any).user_id ?? null,
      resolved_by: context.userId,
      resolved_by_name: name,
      question: data.question || null,
      solved: data.solved,
      became_customer: !!data.becameCustomer,
      amount_bought: amount,
      paid_and_attached: !!data.paidAndAttached,
    });
    if (resErr) console.error("[adminResolveThread] ficha falhou:", resErr.message);

    // 3. Mensagem de sistema no histórico.
    const { error: msgErr } = await context.supabase.from("support_messages").insert({
      thread_id: data.threadId,
      sender_id: context.userId,
      is_admin: true,
      is_system: true,
      body: `✅ Atendimento resolvido por ${name}. Envie uma nova mensagem para abrir outro atendimento.`,
    });
    if (msgErr) console.error("[adminResolveThread] mensagem de sistema falhou:", msgErr);

    return { ok: true, recorded: !resErr };
  });
