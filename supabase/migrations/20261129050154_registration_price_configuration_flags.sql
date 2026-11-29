ALTER TABLE public.inscription_settings
  ADD COLUMN IF NOT EXISTS price_local_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_general_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_raifd_configured boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS price_vip_configured boolean NOT NULL DEFAULT false;
