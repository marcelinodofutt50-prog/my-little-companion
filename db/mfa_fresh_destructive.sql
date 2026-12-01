-- "2FA fresco" para blindar acoes destrutivas de admin (banir, dar cargo,
-- emitir licenca, recriar trial) mesmo em dispositivo confiavel.
-- Aplicar nos DOIS bancos (Lovable Cloud e FILES/producao).
create or replace function public.mfa_stepup_ok()
returns boolean
language sql stable security definer set search_path to 'public'
as $$
  select coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'
      OR NOT EXISTS (
        select 1 from auth.mfa_factors f
        where f.user_id = auth.uid() and f.status = 'verified'
      );
$$;
revoke all on function public.mfa_stepup_ok() from anon;
grant execute on function public.mfa_stepup_ok() to authenticated;
comment on function public.mfa_stepup_ok() is
  'True se a sessao passou 2FA (aal2) ou a conta nao tem 2FA ativo. Dispositivo confiavel nao satisfaz. Blindagem de acoes destrutivas de admin.';
