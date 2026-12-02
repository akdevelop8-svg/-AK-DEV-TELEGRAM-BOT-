-- Add owner-managed channel publishing and replacement of old bot replies.
alter table public.bot_customers
  add column if not exists last_bot_message_id bigint;

update public.bot_sessions
set state = 'idle', payload = '{}'::jsonb, updated_at = now()
where state in ('assistant', 'admin_channel_content', 'admin_promo_setup');

alter table public.bot_sessions
  drop constraint if exists bot_sessions_state_check;

alter table public.bot_sessions
  add constraint bot_sessions_state_check
  check (state in (
    'idle',
    'order_details',
    'order_about',
    'order_budget',
    'order_deadline',
    'order_attachments',
    'admin_quote',
    'admin_service_price',
    'admin_project_create',
    'admin_channel_add'
  ));

create table if not exists public.bot_channels (
  chat_id bigint primary key,
  chat_title text not null,
  username text,
  enabled boolean not null default true,
  next_post_at timestamptz,
  last_published_at timestamptz,
  posts_count integer not null default 0,
  last_topic text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists bot_channels_due_idx
  on public.bot_channels (next_post_at)
  where enabled = true;

alter table public.bot_channels enable row level security;
revoke all on public.bot_channels from anon, authenticated;
grant all on public.bot_channels to service_role;

drop table if exists public.bot_group_promotions;
