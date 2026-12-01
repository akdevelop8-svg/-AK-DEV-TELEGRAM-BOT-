-- AK Develop Telegram bot + website shared data model.
-- Run this migration in the Supabase SQL Editor before enabling order submissions.

create extension if not exists pgcrypto;

create table if not exists public.bot_customers (
  telegram_id bigint primary key,
  first_name text not null default '',
  last_name text,
  username text,
  language text not null default 'en' check (language in ('am', 'en')),
  phone text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.services (
  slug text primary key,
  title_en text not null,
  title_am text not null,
  description_en text not null default '',
  description_am text not null default '',
  starting_price text,
  active boolean not null default true,
  sort_order integer not null default 100,
  updated_at timestamptz not null default now()
);

create table if not exists public.portfolio_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text not null default '',
  category text not null default 'website',
  cover_url text,
  demo_url text,
  video_url text,
  repository_url text,
  featured boolean not null default false,
  visible boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bot_sessions (
  telegram_id bigint primary key references public.bot_customers(telegram_id) on delete cascade,
  state text not null default 'idle' check (state in (
    'idle', 'order_details', 'order_budget', 'order_deadline', 'order_attachments', 'assistant', 'admin_quote', 'admin_service_price', 'admin_project_create'
  )),
  payload jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  idempotency_key uuid unique not null,
  customer_telegram_id bigint not null references public.bot_customers(telegram_id),
  service_slug text not null references public.services(slug),
  description text not null,
  budget text not null default 'Not specified',
  deadline text not null default 'Not specified',
  attachments jsonb not null default '[]'::jsonb,
  status text not null default 'received' check (status in ('received', 'accepted', 'in_progress', 'quoted', 'completed', 'rejected')),
  quote_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  actor_telegram_id bigint,
  event_type text not null,
  message text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists orders_customer_created_idx on public.orders (customer_telegram_id, created_at desc);
create index if not exists orders_status_created_idx on public.orders (status, created_at desc);
create index if not exists portfolio_visible_featured_idx on public.portfolio_projects (visible, featured desc, created_at desc);
create index if not exists order_events_order_created_idx on public.order_events (order_id, created_at desc);

-- These tables are accessed by the server using the Supabase service-role key only.
-- Never expose the service-role key in browser code or client-side website bundles.
alter table public.bot_customers enable row level security;
alter table public.services enable row level security;
alter table public.portfolio_projects enable row level security;
alter table public.bot_sessions enable row level security;
alter table public.orders enable row level security;
alter table public.order_events enable row level security;

revoke all on public.bot_customers from anon, authenticated;
revoke all on public.services from anon, authenticated;
revoke all on public.portfolio_projects from anon, authenticated;
revoke all on public.bot_sessions from anon, authenticated;
revoke all on public.orders from anon, authenticated;
revoke all on public.order_events from anon, authenticated;

grant all on public.bot_customers to service_role;
grant all on public.services to service_role;
grant all on public.portfolio_projects to service_role;
grant all on public.bot_sessions to service_role;
grant all on public.orders to service_role;
grant all on public.order_events to service_role;

insert into public.services (slug, title_en, title_am, description_en, description_am, sort_order)
values
  (
    'website', 'Website Development', 'ድረ-ገጽ ልማት',
    'Business websites, landing pages, portfolios, dashboards and full-stack platforms. Responsive design, performance, security and integrations.',
    'የንግድ ድረ-ገጾች፣ Landing pages፣ ፖርትፎሊዮዎች፣ dashboards እና ሙሉ የድረ-ገጽ ሲስተሞች።',
    1
  ),
  (
    'bot', 'Telegram Bot Development', 'Telegram Bot ልማት',
    'Business automation bots, customer support flows, order management, admin tools and database-connected workflows.',
    'የንግድ አውቶሜሽን ቦቶች፣ customer support፣ ትዕዛዝ አስተዳደር፣ admin tools እና ከዳታቤዝ ጋር የተገናኙ ሂደቶች።',
    2
  ),
  (
    'app', 'Mobile App Development', 'የሞባይል App ልማት',
    'Android and cross-platform application experiences, user accounts, API integrations and notifications.',
    'የAndroid እና cross-platform መተግበሪያዎች፣ የተጠቃሚ መለያዎች፣ API integrations እና notifications።',
    3
  )
on conflict (slug) do nothing;
