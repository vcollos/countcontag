BEGIN;

ALTER TABLE public.indicadores_custom
  ADD COLUMN IF NOT EXISTS code TEXT,
  ADD COLUMN IF NOT EXISTS trend TEXT,
  ADD COLUMN IF NOT EXISTS show_in_catalog BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS show_in_cards BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS system_base BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.indicadores_custom
SET show_in_catalog = TRUE
WHERE show_in_catalog IS NULL;

UPDATE public.indicadores_custom
SET show_in_cards = FALSE
WHERE show_in_cards IS NULL;

UPDATE public.indicadores_custom
SET system_base = FALSE
WHERE system_base IS NULL;

COMMIT;
