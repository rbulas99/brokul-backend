CREATE TABLE IF NOT EXISTS exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name_pl varchar(255) NOT NULL,
  name_en varchar(255) NOT NULL,
  description_pl text,
  description_en text,
  body_part varchar(32) NOT NULL,
  is_bodyweight boolean NOT NULL DEFAULT false,
  is_cardio boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  is_removed boolean NOT NULL DEFAULT false,
  removed_at timestamptz,
  CONSTRAINT exercises_body_part_check CHECK (
    body_part IN (
      'CHEST',
      'BACK',
      'SHOULDERS',
      'BICEPS',
      'TRICEPS',
      'FOREARMS',
      'ABS',
      'QUADRICEPS',
      'HAMSTRINGS',
      'GLUTES',
      'CALVES',
      'FULL_BODY',
      'OTHER'
    )
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS exercises_name_en_unique_idx
ON exercises (name_en);

CREATE INDEX IF NOT EXISTS exercises_body_part_idx
ON exercises (body_part);

CREATE INDEX IF NOT EXISTS exercises_is_bodyweight_idx
ON exercises (is_bodyweight);

CREATE INDEX IF NOT EXISTS exercises_is_cardio_idx
ON exercises (is_cardio);

CREATE INDEX IF NOT EXISTS exercises_is_removed_idx
ON exercises (is_removed);

CREATE INDEX IF NOT EXISTS exercises_name_pl_idx
ON exercises (name_pl);

CREATE INDEX IF NOT EXISTS exercises_name_en_idx
ON exercises (name_en);
