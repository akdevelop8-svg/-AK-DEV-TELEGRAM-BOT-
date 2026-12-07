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
    'agency_bot_creator',
    'agency_review_comment',
    'admin_customer_search',
    'admin_reward_amount'
  ));

create or replace function public.release_ai_generation_quota(
  p_telegram_id bigint,
  p_kind text
) returns boolean
language plpgsql
set search_path to 'public'
as $function$
declare
  updated boolean := false;
  local_day date := (now() at time zone 'Africa/Addis_Ababa')::date;
begin
  if p_kind not in ('bot_builds', 'image_generations') then
    raise exception 'Invalid quota kind';
  end if;

  if p_kind = 'bot_builds' then
    update public.ai_generation_usage
    set bot_builds = greatest(0, bot_builds - 1),
        updated_at = now()
    where telegram_id = p_telegram_id
      and usage_date = local_day
      and bot_builds > 0
    returning true into updated;
  else
    update public.ai_generation_usage
    set image_generations = greatest(0, image_generations - 1),
        updated_at = now()
    where telegram_id = p_telegram_id
      and usage_date = local_day
      and image_generations > 0
    returning true into updated;
  end if;

  return coalesce(updated, false);
end;
$function$;

revoke all on function public.release_ai_generation_quota(bigint, text)
  from public, anon, authenticated;
grant execute on function public.release_ai_generation_quota(bigint, text)
  to service_role;
