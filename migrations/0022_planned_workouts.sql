CREATE TABLE planned_workouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name varchar(120),
  template_id uuid REFERENCES workout_templates(id) ON DELETE SET NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at)
);
CREATE TABLE planned_workout_members (
  plan_id uuid NOT NULL REFERENCES planned_workouts(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('PENDING','ACCEPTED','DECLINED','EXPIRED')),
  PRIMARY KEY (plan_id, user_id)
);
CREATE INDEX planned_member_idx ON planned_workout_members(user_id);
CREATE UNIQUE INDEX one_pending_invitation ON planned_workout_members(user_id) WHERE status = 'PENDING';
