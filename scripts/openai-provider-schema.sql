BEGIN;

DO $$
DECLARE
  provider_check text;
  profile_check text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO provider_check
  FROM pg_constraint
  WHERE conrelid = 'orbsie_authoring_runs'::regclass
    AND conname = 'orbsie_authoring_runs_provider_check'
    AND contype = 'c';

  IF provider_check IS NULL OR position('''openai''' IN provider_check) = 0 THEN
    ALTER TABLE orbsie_authoring_runs
      DROP CONSTRAINT IF EXISTS orbsie_authoring_runs_provider_check,
      ADD CONSTRAINT orbsie_authoring_runs_provider_check CHECK (
        provider IN ('free', 'openrouter', 'openai', 'gateway', 'chatgpt')
      );
  END IF;

  SELECT pg_get_constraintdef(oid) INTO profile_check
  FROM pg_constraint
  WHERE conrelid = 'orbsie_authoring_runs'::regclass
    AND conname = 'orbsie_authoring_runs_review_profile_check'
    AND contype = 'c';

  IF profile_check IS NULL OR position('''openai''' IN profile_check) = 0 THEN
    ALTER TABLE orbsie_authoring_runs
      DROP CONSTRAINT IF EXISTS orbsie_authoring_runs_review_profile_check,
      ADD CONSTRAINT orbsie_authoring_runs_review_profile_check CHECK (
        (review_profile = 'standard' AND remaining_review_slots BETWEEN 0 AND 3)
        OR (review_profile = 'extended' AND provider IN ('gateway', 'openrouter', 'openai')
            AND recovered_from_run_id IS NULL AND remaining_review_slots BETWEEN 0 AND 9)
      );
  END IF;
END;
$$;

ALTER TABLE orbsie_campaign_runs
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'openrouter'
    CHECK (provider IN ('openrouter', 'openai'));

COMMIT;
