-- Retire legacy Telegram group-promotion storage.
-- Channel-only publishing now uses public.bot_channels and AI-generated content.
drop table if exists public.bot_group_promotions;
drop table if exists public.bot_promo_content;
