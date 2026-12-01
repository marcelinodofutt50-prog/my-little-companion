-- Endurecimento de segurança a partir dos advisors do Supabase.
-- Já aplicado na produção (FILES). Aplicar também no banco da Lovable Cloud.
--
-- 1) Funções de TRIGGER não devem ser chamáveis via RPC (/rest/v1/rpc/...).
--    Os triggers continuam disparando normalmente: não dependem de EXECUTE
--    (rodam com os privilégios do dono da tabela/da função).
revoke execute on function public.customer_chat_before_write() from public, anon, authenticated;
revoke execute on function public.enforce_support_thread_client_update() from public, anon, authenticated;
revoke execute on function public.sanitize_client_insert() from public, anon, authenticated;
revoke execute on function public.sync_admin_roles() from public, anon, authenticated;

-- 2) Enviar no chat da comunidade exige login: remove o acesso anônimo.
revoke execute on function public.community_send_guarded(text) from anon, public;

-- 3) search_path fixo evita manipulação de resolução de nomes.
alter function public.is_play_protect_eligible_slug(text) set search_path = public, pg_temp;
