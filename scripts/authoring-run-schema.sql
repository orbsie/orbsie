CREATE TABLE IF NOT EXISTS orbsie_authoring_runs (
  run_id uuid PRIMARY KEY,
  identity_hash text NOT NULL CHECK (identity_hash ~ '^[0-9a-f]{64}$'),
  project_id text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 80),
  provider text NOT NULL CHECK (provider IN ('free', 'openrouter', 'openai', 'gateway', 'chatgpt')),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 256),
  effort text CHECK (effort IS NULL OR length(effort) BETWEEN 1 AND 32),
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  review_profile text NOT NULL DEFAULT 'standard',
  initial_revision bigint NOT NULL CHECK (initial_revision >= 0),
  initial_scene_digest text NOT NULL CHECK (initial_scene_digest ~ '^[0-9a-f]{64}$'),
  phase text NOT NULL DEFAULT 'active' CHECK (phase IN ('active', 'completed', 'reviewing', 'final-review', 'finalized', 'failed')),
  remaining_review_slots smallint NOT NULL DEFAULT 3,
  phase_token_hash text CHECK (phase_token_hash IS NULL OR phase_token_hash ~ '^[0-9a-f]{64}$'),
  phase_token_expires_at timestamptz,
  completed_revision bigint CHECK (completed_revision IS NULL OR completed_revision >= 0),
  completed_scene_digest text CHECK (completed_scene_digest IS NULL OR completed_scene_digest ~ '^[0-9a-f]{64}$'),
  recovered_from_run_id uuid,
  failed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT orbsie_authoring_runs_review_profile_check CHECK (
    (review_profile = 'standard' AND remaining_review_slots BETWEEN 0 AND 3)
    OR (review_profile = 'extended' AND provider IN ('gateway', 'openrouter', 'openai')
        AND recovered_from_run_id IS NULL AND remaining_review_slots BETWEEN 0 AND 9)
  ),
  CHECK ((phase_token_hash IS NULL) = (phase_token_expires_at IS NULL)),
  CHECK (phase NOT IN ('completed', 'reviewing', 'final-review', 'finalized') OR completed_revision IS NOT NULL),
  CHECK (phase NOT IN ('completed', 'reviewing', 'final-review', 'finalized') OR completed_scene_digest IS NOT NULL),
  CHECK (phase <> 'failed' OR failed_at IS NOT NULL),
  CHECK (phase <> 'finalized' OR remaining_review_slots = 0)
);

ALTER TABLE orbsie_authoring_runs
  ALTER COLUMN remaining_review_slots SET DEFAULT 3;

ALTER TABLE orbsie_authoring_runs
  ADD COLUMN IF NOT EXISTS recovered_from_run_id uuid,
  ADD COLUMN IF NOT EXISTS review_profile text NOT NULL DEFAULT 'standard',
  ADD COLUMN IF NOT EXISTS extended_checkpoint_revision bigint CHECK (extended_checkpoint_revision >= 0),
  ADD COLUMN IF NOT EXISTS extended_checkpoint_digest text CHECK (extended_checkpoint_digest ~ '^[0-9a-f]{64}$'),
  ADD COLUMN IF NOT EXISTS extended_review_lease_until timestamptz,
  ADD COLUMN IF NOT EXISTS detached_review_job_id uuid,
  ADD COLUMN IF NOT EXISTS detached_review_payload text,
  ADD COLUMN IF NOT EXISTS detached_review_pending_save boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  provider_constraint_definition text;
  slot_constraint_definition text;
  profile_constraint_definition text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO provider_constraint_definition
  FROM pg_constraint
  WHERE conrelid = 'orbsie_authoring_runs'::regclass
    AND conname = 'orbsie_authoring_runs_provider_check'
    AND contype = 'c';

  IF provider_constraint_definition IS NULL
     OR position('''openai''' IN provider_constraint_definition) = 0 THEN
    ALTER TABLE orbsie_authoring_runs
      DROP CONSTRAINT IF EXISTS orbsie_authoring_runs_provider_check,
      ADD CONSTRAINT orbsie_authoring_runs_provider_check
        CHECK (provider IN ('free', 'openrouter', 'openai', 'gateway', 'chatgpt'));
  END IF;

  SELECT pg_get_constraintdef(oid) INTO profile_constraint_definition
  FROM pg_constraint
  WHERE conrelid = 'orbsie_authoring_runs'::regclass
    AND conname = 'orbsie_authoring_runs_review_profile_check'
    AND contype = 'c';

  IF profile_constraint_definition IS NOT NULL
     AND (position('''openrouter''' IN profile_constraint_definition) = 0
       OR position('''openai''' IN profile_constraint_definition) = 0) THEN
    ALTER TABLE orbsie_authoring_runs
      DROP CONSTRAINT orbsie_authoring_runs_review_profile_check;
    profile_constraint_definition := NULL;
  END IF;

  IF profile_constraint_definition IS NULL THEN
    ALTER TABLE orbsie_authoring_runs
      ADD CONSTRAINT orbsie_authoring_runs_review_profile_check CHECK (
        (review_profile = 'standard' AND remaining_review_slots BETWEEN 0 AND 3)
        OR (review_profile = 'extended' AND provider IN ('gateway', 'openrouter', 'openai')
            AND recovered_from_run_id IS NULL AND remaining_review_slots BETWEEN 0 AND 9)
      );
  END IF;

  SELECT regexp_replace(lower(pg_get_constraintdef(oid)), '[[:space:]()]', '', 'g')
    INTO slot_constraint_definition
  FROM pg_constraint
  WHERE conrelid = 'orbsie_authoring_runs'::regclass
    AND conname = 'orbsie_authoring_runs_remaining_review_slots_check'
    AND contype = 'c';

  IF slot_constraint_definition IN (
    'checkremaining_review_slots>=0andremaining_review_slots<=2',
    'checkremaining_review_slotsbetween0and2',
    'checkremaining_review_slots>=0andremaining_review_slots<=3',
    'checkremaining_review_slotsbetween0and3'
  ) THEN
    ALTER TABLE orbsie_authoring_runs
      DROP CONSTRAINT orbsie_authoring_runs_remaining_review_slots_check;
  ELSIF slot_constraint_definition IS NOT NULL THEN
    RAISE EXCEPTION 'Unexpected remaining_review_slots constraint definition';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'orbsie_authoring_runs'::regclass
      AND conname = 'orbsie_authoring_runs_detached_review_check'
  ) THEN
    ALTER TABLE orbsie_authoring_runs
      ADD CONSTRAINT orbsie_authoring_runs_detached_review_check CHECK (
        (detached_review_job_id IS NULL AND detached_review_payload IS NULL)
        OR (detached_review_job_id IS NOT NULL AND detached_review_payload IS NOT NULL
            AND octet_length(detached_review_payload) BETWEEN 1 AND 786432
            AND review_profile = 'extended' AND provider = 'openrouter')
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS orbsie_authoring_runs_identity_idx
  ON orbsie_authoring_runs(identity_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS orbsie_authoring_runs_expiry_idx
  ON orbsie_authoring_runs(expires_at);
CREATE UNIQUE INDEX IF NOT EXISTS orbsie_authoring_runs_recovered_from_run_id_idx
  ON orbsie_authoring_runs(recovered_from_run_id);
CREATE INDEX IF NOT EXISTS orbsie_authoring_runs_detached_review_expiry_idx
  ON orbsie_authoring_runs(expires_at) WHERE detached_review_job_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS orbsie_extended_review_results (
  run_id uuid NOT NULL REFERENCES orbsie_authoring_runs(run_id) ON DELETE CASCADE,
  call_ordinal smallint NOT NULL CHECK (call_ordinal BETWEEN 1 AND 9),
  review_phase text NOT NULL CHECK (
    (review_phase = 'review' AND call_ordinal < 9)
    OR (review_phase = 'final-review' AND call_ordinal = 9)
  ),
  before_revision bigint NOT NULL CHECK (before_revision >= 0),
  before_digest text NOT NULL CHECK (before_digest ~ '^[0-9a-f]{64}$'),
  after_revision bigint NOT NULL CHECK (after_revision >= before_revision),
  after_digest text NOT NULL CHECK (after_digest ~ '^[0-9a-f]{64}$'),
  response text NOT NULL CHECK (octet_length(response) BETWEEN 1 AND 262144),
  expires_at timestamptz NOT NULL,
  PRIMARY KEY (run_id, call_ordinal)
);

REVOKE ALL ON orbsie_extended_review_results FROM PUBLIC;
CREATE INDEX IF NOT EXISTS orbsie_extended_review_results_expiry_idx
  ON orbsie_extended_review_results(expires_at);
