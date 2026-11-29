-- ============================================================================
-- security_hardening_rpc.sql
-- Fecha superfícies de ataque apontadas pelos advisors de segurança do Supabase.
-- RODAR NOS DOIS BANCOS: Lovable Cloud E FILES (lsnkrdprzdijinstozhv).
--
-- Contexto: um atacante estava testando a segurança do site. Estas funções
-- TRIGGER estavam expostas como RPC (/rest/v1/rpc/...) e podiam ser chamadas
-- por anon/authenticated. Elas disparam como gatilho, independente de EXECUTE,
-- então revogar NÃO quebra nada — só tira o endpoint indevido do ar.
-- `sync_admin_roles` exposto é o mais sério (mexe em papéis).
-- ============================================================================

revoke execute on function public.customer_chat_before_write() from anon, authenticated;
revoke execute on function public.enforce_support_thread_client_update() from anon, authenticated;
revoke execute on function public.sanitize_client_insert() from anon, authenticated;
revoke execute on function public.sync_admin_roles() from anon, authenticated;

-- search_path fixo (evita sequestro de search_path em função sem ele definido).
alter function public.is_play_protect_eligible_slug(_slug text) set search_path = public, pg_temp;

-- ----------------------------------------------------------------------------
-- NÃO alterado de propósito (não são bugs):
-- - manual_sales / mfa_trusted_devices / mfa_trusted_sessions: RLS ligada SEM
--   policy é lockdown correto — só o service role (servidor, admin) acessa.
--   Adicionar policy só enfraqueceria.
-- - is_staff / has_role / mfa_satisfied / is_paying_customer etc.: precisam ser
--   executáveis por authenticated porque são usadas DENTRO das policies de RLS.
-- - Proteção de senha vazada (HaveIBeenPwned): habilite no painel do Supabase
--   em Authentication > Policies (não dá por SQL).
-- ----------------------------------------------------------------------------
