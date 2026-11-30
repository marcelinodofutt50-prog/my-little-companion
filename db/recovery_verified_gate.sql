-- Gate "Proteja sua conta" antes do trial: o membro confirma que o e-mail
-- recebe codigo (recuperacao por codigo garantida) antes de resgatar.
-- Aplicar nos DOIS bancos (Lovable Cloud e FILES/producao).
alter table public.profiles add column if not exists recovery_verified_at timestamptz;
comment on column public.profiles.recovery_verified_at is
  'Quando o membro confirmou que o e-mail dele recebe codigo (recuperacao por codigo garantida). Gate obrigatorio antes de resgatar o trial.';
