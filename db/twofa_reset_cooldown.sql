-- Cooldown do auto-atendimento "Perdeu seu 2FA?" (recriar acesso).
-- Aplicar nos DOIS bancos (Lovable Cloud e FILES/producao), igual as outras migracoes.
alter table public.licenses add column if not exists last_2fa_reset_at timestamptz;
comment on column public.licenses.last_2fa_reset_at is
  'Ultima vez que o cliente recriou o acesso por perda de 2FA. Trava o auto-atendimento por 30 dias; staff nao sobrescreve dentro do prazo.';
