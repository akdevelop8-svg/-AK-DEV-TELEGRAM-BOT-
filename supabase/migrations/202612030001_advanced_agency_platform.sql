alter table public.bot_customers
  add column if not exists referral_code text,
  add column if not exists referred_by bigint references public.bot_customers(telegram_id) on delete set null;

update public.bot_customers
set referral_code = upper(substr(md5(telegram_id::text || ':' || created_at::text), 1, 10))
where referral_code is null;

create unique index if not exists bot_customers_referral_code_uidx
  on public.bot_customers (referral_code);
create index if not exists bot_customers_referred_by_idx
  on public.bot_customers (referred_by);

create table if not exists public.customer_reviews (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete cascade,
  customer_telegram_id bigint not null references public.bot_customers(telegram_id) on delete cascade,
  rating integer not null check (rating between 1 and 5),
  comment text,
  visible boolean not null default true,
  created_at timestamptz not null default now()
);

create index if not exists customer_reviews_created_at_idx
  on public.customer_reviews (created_at desc);

create table if not exists public.referral_rewards (
  id uuid primary key default gen_random_uuid(),
  referrer_telegram_id bigint not null references public.bot_customers(telegram_id) on delete cascade,
  referred_telegram_id bigint not null unique references public.bot_customers(telegram_id) on delete cascade,
  order_id uuid not null unique references public.orders(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  amount_etb numeric(12,2) check (amount_etb is null or amount_etb > 0),
  reviewed_by bigint,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists referral_rewards_referrer_idx
  on public.referral_rewards (referrer_telegram_id, created_at desc);
create index if not exists referral_rewards_status_idx
  on public.referral_rewards (status, created_at desc);

alter table public.customer_reviews enable row level security;
alter table public.referral_rewards enable row level security;

revoke all on public.customer_reviews from anon, authenticated;
revoke all on public.referral_rewards from anon, authenticated;
grant select, insert, update, delete on public.customer_reviews to service_role;
grant select, insert, update, delete on public.referral_rewards to service_role;