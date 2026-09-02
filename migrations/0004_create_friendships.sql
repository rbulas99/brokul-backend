CREATE TABLE IF NOT EXISTS friendships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sender_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status varchar(16) NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT friendships_not_self_check CHECK (sender_id <> receiver_id),
  CONSTRAINT friendships_status_check CHECK (status IN ('PENDING', 'ACCEPTED'))
);

CREATE UNIQUE INDEX IF NOT EXISTS friendships_unordered_pair_unique_idx
ON friendships (
  LEAST(sender_id, receiver_id),
  GREATEST(sender_id, receiver_id)
);

CREATE INDEX IF NOT EXISTS friendships_sender_id_idx
ON friendships (sender_id);

CREATE INDEX IF NOT EXISTS friendships_receiver_id_idx
ON friendships (receiver_id);

CREATE INDEX IF NOT EXISTS friendships_status_idx
ON friendships (status);
