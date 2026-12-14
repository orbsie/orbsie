CREATE TABLE IF NOT EXISTS public.orbsie_raw_provider_outputs (
 id uuid PRIMARY KEY,
 request_id uuid NOT NULL,
 source text NOT NULL CHECK(source IN ('generation','review','hosted-generation','hosted-review')),
 round smallint NOT NULL CHECK(round BETWEEN 1 AND 6),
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

ALTER TABLE public.orbsie_raw_provider_outputs
 ADD COLUMN IF NOT EXISTS stage text NOT NULL DEFAULT 'provider-output'
 CHECK(stage IN ('scene-input','provider-input','provider-output','scene-output'));

ALTER TABLE public.orbsie_raw_provider_outputs
 ADD COLUMN IF NOT EXISTS capture_limit integer NOT NULL DEFAULT 2097152
 CHECK(capture_limit IN (2097152,10485760));

DO $capture_limits$
DECLARE constraint_name text;
BEGIN
 IF NOT EXISTS (
   SELECT 1 FROM pg_constraint
   WHERE conrelid='public.orbsie_raw_provider_outputs'::regclass
     AND conname='orbsie_authoring_capture_size_v2'
 ) THEN
   FOR constraint_name IN
     SELECT conname FROM pg_constraint
     WHERE conrelid='public.orbsie_raw_provider_outputs'::regclass
       AND contype='c' AND pg_get_constraintdef(oid) LIKE '%2097152%'
       AND pg_get_constraintdef(oid) LIKE '%captured_bytes%'
   LOOP
     EXECUTE format('ALTER TABLE public.orbsie_raw_provider_outputs DROP CONSTRAINT %I', constraint_name);
   END LOOP;
   ALTER TABLE public.orbsie_raw_provider_outputs
     ADD CONSTRAINT orbsie_authoring_capture_size_v2
     CHECK(captured_bytes BETWEEN 0 AND capture_limit AND captured_bytes = least(observed_bytes, capture_limit));
 END IF;
END $capture_limits$;

-- One initial response, at most three admitted catalog lookups, and two
-- separately admitted output continuations. Preserve all existing captures.
ALTER TABLE public.orbsie_raw_provider_outputs
 DROP CONSTRAINT IF EXISTS orbsie_raw_provider_outputs_round_check;
ALTER TABLE public.orbsie_raw_provider_outputs
 ADD CONSTRAINT orbsie_raw_provider_outputs_round_check
 CHECK(round BETWEEN 1 AND 6);
