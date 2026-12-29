CREATE TABLE IF NOT EXISTS therapy_sessions (
  id serial PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title text NOT NULL DEFAULT '',
  session_date text NOT NULL,
  duration_minutes integer,
  input_type text NOT NULL,
  source_text text NOT NULL,
  status text NOT NULL DEFAULT 'processing',
  report jsonb,
  processing_started_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS therapy_sessions_user_date_idx ON therapy_sessions(user_id, session_date);
CREATE TABLE IF NOT EXISTS action_items (
  id serial PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id integer REFERENCES therapy_sessions(id) ON DELETE CASCADE,
  text text NOT NULL,
  completed boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'manual',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS action_items_user_idx ON action_items(user_id);
CREATE TABLE IF NOT EXISTS journal_entries (
  id serial PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id integer REFERENCES therapy_sessions(id) ON DELETE SET NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS journal_entries_user_idx ON journal_entries(user_id);
CREATE TABLE IF NOT EXISTS therapy_goals (
  id serial PRIMARY KEY,
  user_id varchar NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS therapy_goals_user_idx ON therapy_goals(user_id);
