CREATE TABLE IF NOT EXISTS workouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name varchar(120) NOT NULL,
  created_by uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status varchar(16) NOT NULL,
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workouts_status_check CHECK (status IN ('ACTIVE', 'COMPLETED', 'REMOVED'))
);

CREATE INDEX IF NOT EXISTS workouts_created_by_idx
ON workouts (created_by);

CREATE INDEX IF NOT EXISTS workouts_status_idx
ON workouts (status);

CREATE INDEX IF NOT EXISTS workouts_started_at_idx
ON workouts (started_at);

CREATE TABLE IF NOT EXISTS workout_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_id uuid NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  joined_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS workout_participants_workout_user_idx
ON workout_participants (workout_id, user_id);

CREATE INDEX IF NOT EXISTS workout_participants_workout_id_idx
ON workout_participants (workout_id);

CREATE INDEX IF NOT EXISTS workout_participants_user_id_idx
ON workout_participants (user_id);

CREATE TABLE IF NOT EXISTS workout_blocks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workout_id uuid NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS workout_blocks_workout_position_idx
ON workout_blocks (workout_id, position);

CREATE INDEX IF NOT EXISTS workout_blocks_workout_id_idx
ON workout_blocks (workout_id);

CREATE TABLE IF NOT EXISTS workout_block_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  block_id uuid NOT NULL REFERENCES workout_blocks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS workout_block_exercises_block_user_idx
ON workout_block_exercises (block_id, user_id);

CREATE INDEX IF NOT EXISTS workout_block_exercises_block_id_idx
ON workout_block_exercises (block_id);

CREATE INDEX IF NOT EXISTS workout_block_exercises_user_id_idx
ON workout_block_exercises (user_id);

CREATE INDEX IF NOT EXISTS workout_block_exercises_exercise_id_idx
ON workout_block_exercises (exercise_id);
