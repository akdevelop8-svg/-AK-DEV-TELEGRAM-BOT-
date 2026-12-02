-- Follow-up fixes for the AK Develop Telegram bot.
-- Adds fields/tables used by the bot and disables the retired App Development service.

alter table public.orders add column if not exists project_name text not null default 'Untitled project';

alter table public.bot_sessions drop constraint if exists bot_sessions_state_check;
alter table public.bot_sessions add constraint bot_sessions_state_check check (state in (
  'idle', 'order_details', 'order_about', 'order_budget', 'order_deadline',
  'order_attachments', 'assistant', 'admin_quote', 'admin_service_price',
  'admin_project_create'
));

update public.services set active = false, updated_at = now() where slug = 'app';
