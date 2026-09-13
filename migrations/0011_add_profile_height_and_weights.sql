ALTER TABLE users
ADD COLUMN IF NOT EXISTS height_cm integer;

CREATE TABLE IF NOT EXISTS user_weights (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date date NOT NULL,
  weight numeric(5,2) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_weights_positive_weight_check CHECK (weight > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS user_weights_user_date_idx
ON user_weights (user_id, date);

CREATE INDEX IF NOT EXISTS user_weights_user_date_order_idx
ON user_weights (user_id, date);
