ALTER TABLE workout_exercise_sets
ADD COLUMN IF NOT EXISTS is_warming boolean NOT NULL DEFAULT false;
