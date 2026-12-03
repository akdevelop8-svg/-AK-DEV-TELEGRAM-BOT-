-- Separate, allowlist-scoped memory for the personal Telegram assistant.
-- Run this in the Supabase SQL Editor. Never expose the service-role key to clients.
create table if not exists public.personal_assistant_chat_state (
  chat_id text primary key,
  last_speaker text not null default 'owner' check (last_speaker in ('owner','assistant')),
  intro_sent boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.personal_assistant_messages (
  id bigint generated always as identity primary key,
  chat_id text not null references public.personal_assistant_chat_state(chat_id) on delete cascade,
  role text not null check (role in ('owner','contact','assistant')),
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists personal_assistant_messages_chat_created_idx
  on public.personal_assistant_messages (chat_id, created_at desc);

alter table public.personal_assistant_chat_state enable row level security;
alter table public.personal_assistant_messages enable row level security;
-- No anon/authenticated policies: only the server-side service-role client can access these tables.
