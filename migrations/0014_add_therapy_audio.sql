ALTER TABLE therapy_sessions ADD COLUMN IF NOT EXISTS consent_at timestamptz;
CREATE TABLE IF NOT EXISTS audio_chunks (
  session_id integer NOT NULL REFERENCES therapy_sessions(id) ON DELETE CASCADE,
  part integer NOT NULL,
  seq integer NOT NULL,
  data bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS audio_chunks_part_seq_unique ON audio_chunks(session_id, part, seq);
