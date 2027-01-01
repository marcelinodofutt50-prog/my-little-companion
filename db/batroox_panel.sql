-- Adiciona o painel "batroox" (VPS própria da BATROOX) ao conjunto de painéis
-- aceitos. Sem isto, o banco rejeita qualquer licença ou registro de servidor
-- com panel = 'batroox' (CHECK constraint antigo só permitia v455/v457/v46).
--
-- IMPORTANTE (ver AGENTS.md): aplicar ESTE arquivo nos DOIS backends —
-- o Cloud/EXT e o FILES_SUPABASE (que o site publicado usa). Se rodar só em um,
-- o site em produção continua recusando 'batroox'.

-- licenses.panel
alter table public.licenses drop constraint if exists licenses_panel_check;
alter table public.licenses
  add constraint licenses_panel_check
  check (panel = any (array['v455'::text, 'v457'::text, 'v46'::text, 'batroox'::text]));

-- panel_servers.panel
alter table public.panel_servers drop constraint if exists panel_servers_panel_check;
alter table public.panel_servers
  add constraint panel_servers_panel_check
  check (panel = any (array['v455'::text, 'v457'::text, 'v46'::text, 'batroox'::text]));
