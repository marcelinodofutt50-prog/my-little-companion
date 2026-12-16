import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useEffect } from "react";
import { useServerFn } from "@tanstack/react-start";
import { forceReloadSchema } from "@/lib/admin.functions";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // Guard de UI: lê a sessão local (instantâneo), sem ida à rede a cada troca
    // de aba. A validação real do token acontece no servidor (requireSupabaseAuth)
    // em toda chamada de dado.
    const { data } = await supabase.auth.getSession();
    if (!data.session?.user) throw redirect({ to: "/auth" });
    return { user: data.session.user };
  },
  component: AuthenticatedLayout,
});

function AuthenticatedLayout() {
  const triggerReload = useServerFn(forceReloadSchema);

  useEffect(() => {
    // Sincroniza o cache de schema UMA vez por sessão (antes rodava em todo
    // carregamento autenticado, fazendo um round-trip extra e podendo degradar o
    // PostgREST bem na hora em que o painel busca as conversas). A primeira
    // visita ainda corrige cache velho; as navegações seguintes não repetem.
    try {
      if (sessionStorage.getItem("schema_synced") === "1") return;
    } catch { /* sem sessionStorage: segue e sincroniza mesmo assim */ }

    const checkAndReload = async () => {
      try {
        await triggerReload();
        try { sessionStorage.setItem("schema_synced", "1"); } catch { /* ignore */ }
      } catch (e) {
        // Não bloqueia a UI: é otimização em segundo plano.
        console.warn("[auth-gate] Background schema sync skipped or failed", e);
      }
    };

    checkAndReload();
  }, [triggerReload]);

  return <Outlet />;
}


