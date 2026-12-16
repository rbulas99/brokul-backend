ALTER TABLE workout_template_exercises
ADD COLUMN sets_count integer NOT NULL DEFAULT 3 CHECK (sets_count >= 0);
