CREATE INDEX planned_workouts_expiry ON planned_workouts(ends_at);
DELETE FROM planned_workouts WHERE ends_at <= now();

-- Keep the earliest hosted plan on days with legacy duplicates. Retain the
-- remaining records until expiry without exposing a plan without its host.
WITH hosted AS (
  SELECT id, row_number() OVER (
    PARTITION BY creator_id, (starts_at AT TIME ZONE 'Europe/Warsaw')::date
    ORDER BY starts_at, created_at, id
  ) AS n FROM planned_workouts
)
UPDATE planned_workout_members SET status='EXPIRED'
WHERE plan_id IN (SELECT id FROM hosted WHERE n > 1);

WITH ranked AS (
  SELECT m.plan_id, m.user_id, m.status,
    first_value(m.status) OVER priority AS first_status,
    row_number() OVER priority AS n
  FROM planned_workout_members m JOIN planned_workouts p ON p.id=m.plan_id
  WHERE m.status IN ('ACCEPTED','PENDING')
  WINDOW priority AS (
    PARTITION BY m.user_id, (p.starts_at AT TIME ZONE 'Europe/Warsaw')::date
    ORDER BY (m.user_id=p.creator_id) DESC, (m.status='ACCEPTED') DESC, p.starts_at, p.id
  )
)
UPDATE planned_workout_members m SET status='DECLINED' FROM ranked r
WHERE r.n > 1 AND r.first_status='ACCEPTED' AND r.plan_id=m.plan_id AND r.user_id=m.user_id;

CREATE TABLE notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  plan_name text,
  plan_id uuid REFERENCES planned_workouts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz
);
CREATE INDEX notifications_inbox ON notifications(recipient_id, created_at DESC, id DESC);
CREATE INDEX notifications_plan ON notifications(plan_id);
