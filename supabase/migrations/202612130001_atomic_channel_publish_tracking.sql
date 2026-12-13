CREATE OR REPLACE FUNCTION public.mark_bot_channel_published(
  p_chat_id bigint,
  p_topic text,
  p_source text DEFAULT 'scheduled'
)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $function$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_next_post_at timestamptz;
BEGIN
  IF p_source NOT IN ('manual', 'scheduled') THEN
    RAISE EXCEPTION 'Invalid channel publish source: %', p_source;
  END IF;

  IF p_source = 'scheduled' THEN
    SELECT candidate
      INTO v_next_post_at
    FROM (
      SELECT date_trunc('day', v_now)
             + make_interval(days => day_offset, hours => hour_value) AS candidate
      FROM generate_series(0, 1) AS day_offset
      CROSS JOIN unnest(ARRAY[4, 9, 16]) AS hour_value
    ) AS slots
    WHERE candidate > v_now
    ORDER BY candidate
    LIMIT 1;

    IF v_next_post_at IS NULL THEN
      RAISE EXCEPTION 'Could not calculate the next channel publishing slot';
    END IF;
  END IF;

  UPDATE public.bot_channels
     SET posts_count = COALESCE(posts_count, 0) + 1,
         last_topic = left(COALESCE(p_topic, ''), 180),
         last_published_at = v_now,
         updated_at = v_now,
         next_post_at = CASE
           WHEN p_source = 'scheduled' THEN v_next_post_at
           ELSE next_post_at
         END
   WHERE chat_id = p_chat_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Channel is no longer registered: %', p_chat_id;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.mark_bot_channel_published(bigint, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mark_bot_channel_published(bigint, text, text) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_bot_channel_published(bigint, text, text) TO service_role;

NOTIFY pgrst, 'reload schema';
