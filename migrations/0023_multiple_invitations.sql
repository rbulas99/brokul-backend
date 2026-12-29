DROP INDEX IF EXISTS one_pending_invitation;
ALTER TABLE planned_workouts ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
