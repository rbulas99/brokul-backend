CREATE TABLE IF NOT EXISTS workout_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name varchar(120) NOT NULL,
  description text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS workout_templates_user_id_idx
ON workout_templates (user_id);

CREATE INDEX IF NOT EXISTS workout_templates_user_name_idx
ON workout_templates (user_id, name);

CREATE TABLE IF NOT EXISTS workout_template_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  template_id uuid NOT NULL REFERENCES workout_templates(id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
  position integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workout_template_exercises_positive_position_check CHECK (position > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS workout_template_exercises_template_position_idx
ON workout_template_exercises (template_id, position);

CREATE INDEX IF NOT EXISTS workout_template_exercises_template_id_idx
ON workout_template_exercises (template_id);

CREATE INDEX IF NOT EXISTS workout_template_exercises_exercise_id_idx
ON workout_template_exercises (exercise_id);
