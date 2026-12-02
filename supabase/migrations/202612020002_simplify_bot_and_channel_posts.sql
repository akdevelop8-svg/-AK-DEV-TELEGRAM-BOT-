-- Retire group automation and allow the simplified bot's private channel-post session.
update public.bot_sessions
set state = 'idle', payload = '{}'::jsonb, updated_at = now()
where state in ('assistant', 'admin_promo_setup');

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
    'admin_channel_content'
  ));

drop table if exists public.bot_group_promotions;
