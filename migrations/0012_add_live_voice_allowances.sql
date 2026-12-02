CREATE TABLE IF NOT EXISTS live_voice_allowances (
  id text PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_free boolean NOT NULL,
  started_at timestamptz NOT NULL,
  connected_at timestamptz,
  ended_at timestamptz,
  expires_at timestamptz NOT NULL,
  max_seconds integer NOT NULL,
  charged_seconds integer,
  provider_call_id text,
  end_result jsonb
);
CREATE INDEX IF NOT EXISTS live_voice_allowances_user_started_idx ON live_voice_allowances(user_id, started_at);
