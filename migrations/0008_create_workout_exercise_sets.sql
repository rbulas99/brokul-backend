CREATE TABLE IF NOT EXISTS workout_exercise_sets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_block_exercise_id uuid NOT NULL REFERENCES workout_block_exercises(id) ON DELETE CASCADE,
  position integer NOT NULL,
  reps integer,
  weight numeric(7,2),
  duration_seconds integer,
  is_warming boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_exercise_sets_positive_reps_check CHECK (reps IS NULL OR reps > 0),
  CONSTRAINT workout_exercise_sets_positive_weight_check CHECK (weight IS NULL OR weight >= 0),
  CONSTRAINT workout_exercise_sets_positive_duration_check CHECK (duration_seconds IS NULL OR duration_seconds > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS workout_exercise_sets_assignment_position_idx
ON workout_exercise_sets (workout_block_exercise_id, position);

CREATE INDEX IF NOT EXISTS workout_exercise_sets_assignment_id_idx
ON workout_exercise_sets (workout_block_exercise_id);
