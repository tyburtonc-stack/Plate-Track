-- Daily AI usage counts, so a shared link can't run up the Anthropic bill.
-- Run once in Supabase (Dashboard → SQL Editor → New query → paste → Run). Safe to run again.
--
-- The AI worker calls pt_ai_use() with the signed-in user's token before every AI request and
-- refuses once that user (or the whole app) is over the day's limit set in wrangler.toml.
-- Users can call the function themselves, but it only ever adds 1 to their own count: there is
-- no way for them to read, lower or reset the table. Until this is run, the worker has no limits.

CREATE TABLE IF NOT EXISTS public.ai_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day     date NOT NULL DEFAULT current_date,
  n       integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, day)
);
CREATE INDEX IF NOT EXISTS ai_usage_day ON public.ai_usage (day);

-- No policies: only the function below (which runs as its owner) touches this table.
ALTER TABLE public.ai_usage ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ai_usage FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.pt_ai_use()
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  mine  integer;
  total integer;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not signed in';
  END IF;
  INSERT INTO ai_usage (user_id, day, n) VALUES (auth.uid(), current_date, 1)
  ON CONFLICT (user_id, day) DO UPDATE SET n = ai_usage.n + 1
  RETURNING n INTO mine;
  SELECT coalesce(sum(n), 0) INTO total FROM ai_usage WHERE day = current_date;
  RETURN json_build_object('mine', mine, 'total', total);
END;
$$;

REVOKE ALL ON FUNCTION public.pt_ai_use() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pt_ai_use() TO authenticated;
