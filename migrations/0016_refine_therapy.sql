ALTER TABLE action_items ADD COLUMN IF NOT EXISTS details text NOT NULL DEFAULT '';
ALTER TABLE action_items ADD COLUMN IF NOT EXISTS quote text NOT NULL DEFAULT '';
ALTER TABLE action_items ADD COLUMN IF NOT EXISTS source_timestamp text NOT NULL DEFAULT '';
ALTER TABLE therapy_appointments ALTER COLUMN scheduled_at DROP NOT NULL;
