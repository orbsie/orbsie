CREATE TABLE IF NOT EXISTS orbsie_campaign_runs (
  run_id uuid PRIMARY KEY,
  identity_hash text NOT NULL CHECK (identity_hash ~ '^[0-9a-f]{64}$'),
  project_id text NOT NULL CHECK (length(project_id) BETWEEN 1 AND 80),
  provider text NOT NULL DEFAULT 'openrouter' CHECK (provider IN ('openrouter', 'openai')),
  model text NOT NULL CHECK (length(model) BETWEEN 1 AND 256),
  effort text CHECK (effort IS NULL OR length(effort) BETWEEN 1 AND 32),
  base_revision bigint NOT NULL CHECK (base_revision >= 0),
  base_digest text NOT NULL CHECK (base_digest ~ '^[0-9a-f]{64}$'),
  request_fingerprint text NOT NULL CHECK (request_fingerprint ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'finished', 'cancelled')),
  used_calls smallint NOT NULL DEFAULT 0 CHECK (used_calls BETWEEN 0 AND 10),
  expires_at timestamptz NOT NULL,
  UNIQUE (identity_hash, project_id, base_revision, base_digest, request_fingerprint)
);

ALTER TABLE orbsie_campaign_runs
  ADD COLUMN IF NOT EXISTS provider text NOT NULL DEFAULT 'openrouter'
    CHECK (provider IN ('openrouter', 'openai'));

CREATE INDEX IF NOT EXISTS orbsie_campaign_runs_scope_expiry_idx
  ON orbsie_campaign_runs (identity_hash, project_id, expires_at DESC)
  WHERE status <> 'finished';

CREATE TABLE IF NOT EXISTS orbsie_campaign_inference_claims (
  run_id uuid NOT NULL REFERENCES orbsie_campaign_runs(run_id) ON DELETE CASCADE,
  call_ordinal smallint NOT NULL CHECK (call_ordinal BETWEEN 1 AND 10),
  level_index smallint NOT NULL CHECK (level_index BETWEEN 0 AND 9),
  stage_ordinal smallint NOT NULL CHECK (stage_ordinal BETWEEN 0 AND 2),
  token_hash text NOT NULL CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'abandoned')),
  lease_expires_at timestamptz NOT NULL,
  PRIMARY KEY (run_id, call_ordinal),
  UNIQUE (run_id, level_index, stage_ordinal),
  UNIQUE (run_id, token_hash)
);

CREATE UNIQUE INDEX IF NOT EXISTS orbsie_campaign_active_claim_idx
  ON orbsie_campaign_inference_claims (run_id) WHERE status = 'active';

REVOKE ALL ON orbsie_campaign_runs, orbsie_campaign_inference_claims FROM PUBLIC;
