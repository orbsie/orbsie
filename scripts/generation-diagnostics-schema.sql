CREATE TABLE IF NOT EXISTS public.orbsie_generation_incidents (
  run_id uuid PRIMARY KEY,
  request_id uuid,
  session_id text CHECK (session_id ~ '^[a-z]{1,12}-[a-z]{1,12}-u[a-z0-9]{1,25}$'),
  received_at timestamptz NOT NULL DEFAULT now(),
  visitor_hash text NOT NULL CHECK (visitor_hash ~ '^[0-9a-f]{64}$'),
  network_hash text NOT NULL CHECK (network_hash ~ '^[0-9a-f]{64}$'),
  report jsonb NOT NULL CHECK (jsonb_typeof(report) = 'object' AND octet_length(report::text) <= 12288)
);
REVOKE ALL ON public.orbsie_generation_incidents FROM PUBLIC;

CREATE INDEX IF NOT EXISTS orbsie_generation_incidents_expiry_idx
  ON public.orbsie_generation_incidents (received_at);
CREATE INDEX IF NOT EXISTS orbsie_generation_incidents_request_idx
  ON public.orbsie_generation_incidents (request_id, received_at) WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS orbsie_generation_incidents_session_idx
  ON public.orbsie_generation_incidents (session_id, received_at) WHERE session_id IS NOT NULL;
