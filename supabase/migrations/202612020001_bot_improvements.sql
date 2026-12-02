-- Follow-up fixes for the AK Develop Telegram bot.
-- Adds fields/tables used by the bot and disables the retired App Development service.

alter table public.orders add column if not exists project_name text not null default 'Untitled project';

alter table public.bot_sessions drop constraint if exists bot_sessions_state_check;
alter table public.bot_sessions add constraint bot_sessions_state_check check (state in (
  'idle', 'order_details', 'order_about', 'order_budget', 'order_deadline',
  'order_attachments', 'assistant', 'admin_quote', 'admin_service_price',
  'admin_project_create', 'admin_promo_setup'
));

create table if not exists public.bot_promo_content (
  id text primary key default 'default' check (id = 'default'),
  photo_file_id text,
  caption text not null default '',
  updated_at timestamptz not null default now()
);

create table if not exists public.bot_group_promotions (
  chat_id bigint primary key,
  chat_title text,
  enabled boolean not null default false,
  lead_detection_enabled boolean not null default false,
  next_post_at timestamptz,
  last_posted_at timestamptz,
  last_lead_reply_at timestamptz,
  updated_at timestamptz not null default now()
);

create index if not exists bot_group_promotions_due_idx
  on public.bot_group_promotions (next_post_at)
  where enabled = true;

alter table public.bot_promo_content enable row level security;
alter table public.bot_group_promotions enable row level security;
revoke all on public.bot_promo_content from anon, authenticated;
revoke all on public.bot_group_promotions from anon, authenticated;
grant all on public.bot_promo_content to service_role;
grant all on public.bot_group_promotions to service_role;

update public.services set active = false, updated_at = now() where slug = 'app';
