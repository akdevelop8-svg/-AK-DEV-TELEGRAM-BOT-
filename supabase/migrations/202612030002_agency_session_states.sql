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
    'admin_channel_add',
    'agency_assistant',
    'agency_review_comment',
    'admin_customer_search',
    'admin_reward_amount'
  ));

create index if not exists customer_reviews_customer_telegram_id_idx
  on public.customer_reviews (customer_telegram_id);