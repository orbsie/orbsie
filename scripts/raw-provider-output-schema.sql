CREATE TABLE IF NOT EXISTS public.orbsie_raw_provider_outputs (
 id uuid PRIMARY KEY,
 request_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('generation','review','hosted-generation','hosted-review')),
 round smallint NOT NULL CHECK(round BETWEEN 1 AND 3),
 format text NOT NULL CHECK(format IN ('sse','json','text','ndjson','other')),
 observed_bytes bigint NOT NULL CHECK(observed_bytes >= 0),
 captured_bytes integer NOT NULL CHECK(captured_bytes BETWEEN 0 AND 2097152),
 complete boolean NOT NULL,
 truncated boolean NOT NULL,
 body bytea NOT NULL CHECK(octet_length(body) = captured_bytes),
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(captured_bytes = least(observed_bytes, 2097152)),
 CHECK(truncated = (observed_bytes > captured_bytes))
);
REVOKE ALL ON public.orbsie_raw_provider_outputs FROM PUBLIC;
CREATE INDEX IF NOT EXISTS orbsie_raw_provider_outputs_created_idx
 ON public.orbsie_raw_provider_outputs(created_at,id);
CREATE INDEX IF NOT EXISTS orbsie_raw_provider_outputs_request_idx
 ON public.orbsie_raw_provider_outputs(request_id,created_at);
