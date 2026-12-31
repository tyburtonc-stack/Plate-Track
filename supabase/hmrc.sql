-- HMRC Making Tax Digital connection for PlateTrack.
-- Run once in Supabase (Dashboard → SQL Editor → New query → paste → Run). Safe to run again.
--
-- Access tokens and refresh tokens live only in these tables, encrypted by the HMRC worker.
-- The browser never sees them. Row Level Security is on and anon/authenticated have no grants,
-- so only the worker (service role) can read or write the rows.

CREATE TABLE IF NOT EXISTS public.hmrc_connections (
  user_id            uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  nino               text,
  business_id        text,
  access_token_enc   text NOT NULL,
  refresh_token_enc  text NOT NULL,
  token_expires_at   timestamptz NOT NULL,
  scope              text NOT NULL DEFAULT '',
  connected_at       timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hmrc_oauth_states (
  state          text PRIMARY KEY,
  user_id        uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  code_verifier  text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.hmrc_submissions (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  tax_year        text NOT NULL,
  quarter         integer,
  kind            text NOT NULL,
  payload         jsonb,
  hmrc_status     integer,
  correlation_id  text,
  calculation_id  text,
  response        jsonb,
  created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS hmrc_submissions_user_year ON public.hmrc_submissions (user_id, tax_year, created_at DESC);
CREATE INDEX IF NOT EXISTS hmrc_oauth_states_created ON public.hmrc_oauth_states (created_at);

ALTER TABLE public.hmrc_connections  ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hmrc_oauth_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.hmrc_submissions  ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.hmrc_connections  FROM anon, authenticated;
REVOKE ALL ON public.hmrc_oauth_states FROM anon, authenticated;
REVOKE ALL ON public.hmrc_submissions  FROM anon, authenticated;
