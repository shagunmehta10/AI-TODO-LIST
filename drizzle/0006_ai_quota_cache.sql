CREATE TABLE IF NOT EXISTS ai_usage (
  id bigserial PRIMARY KEY,
  user_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_usage_user_created_idx
  ON ai_usage (user_id, created_at);
CREATE INDEX IF NOT EXISTS ai_usage_created_idx
  ON ai_usage (created_at);

CREATE TABLE IF NOT EXISTS ai_response_cache (
  cache_key text PRIMARY KEY,
  user_id text NOT NULL,
  response_json jsonb NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ai_response_cache_expiry_idx
  ON ai_response_cache (expires_at);
