ALTER TABLE action_items ADD COLUMN IF NOT EXISTS completed_at timestamptz;
CREATE TABLE IF NOT EXISTS therapy_appointments (
  user_id varchar PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  scheduled_at timestamptz NOT NULL,
  notes text NOT NULL DEFAULT ''
);
