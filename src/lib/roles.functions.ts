import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/**
 * Papel do usuário logado resolvido no servidor (com fallback quando a RPC
 * `has_role` não está disponível para o client autenticado).
 */
export const getMyRole = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { resolveRoles } = await import("@/lib/roles.server");
    const { isAdmin, isModerator, isSupport } = await resolveRoles(context);
    // Precedência por nível: admin > support(Moderador) > moderator(Suporte).
    // DB "support" = Moderador (painel sem financeiro); DB "moderator" = Suporte (só Central da Equipe).
    return {
      role: isAdmin ? "admin" : isSupport ? "support" : isModerator ? "moderator" : "user",
    };
  });
