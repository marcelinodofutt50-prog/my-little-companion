-- Data repair, not a schema migration. Add the BATROOX monthly server-fee
-- catalog entry (R$250, cutoff on the 20th). Preserve any existing price or
-- administrative activation decision already made in the panel.
INSERT INTO public.plans (slug, name, description, price_brl, days, category, active, sort_order, status)
VALUES ('server-monthly-batroox', 'Renovação Servidor — BATROOX',
        'Taxa mensal do servidor BATROOX (corte todo dia 20).',
        250.00, 30, 'server', true, 6, 'published')
ON CONFLICT (slug) DO NOTHING;
