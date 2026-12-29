ALTER TABLE planned_workouts
  ADD COLUMN description text,
  ADD COLUMN repeat_workout_id uuid REFERENCES workouts(id) ON DELETE SET NULL;

UPDATE planned_workouts SET name = 'Trening' WHERE name IS NULL OR btrim(name) = '';
ALTER TABLE planned_workouts ALTER COLUMN name SET NOT NULL,
  ADD CHECK (btrim(name) <> '');

CREATE TABLE planned_workout_exercises (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES planned_workouts(id) ON DELETE CASCADE,
  exercise_id uuid NOT NULL REFERENCES exercises(id) ON DELETE RESTRICT,
  position integer NOT NULL,
  sets_count integer NOT NULL DEFAULT 3 CHECK (sets_count >= 0),
  UNIQUE (plan_id, position)
);

INSERT INTO planned_workout_exercises(plan_id, exercise_id, position, sets_count)
SELECT p.id, e.exercise_id, e.position, e.sets_count
FROM planned_workouts p JOIN workout_template_exercises e ON e.template_id = p.template_id
JOIN workout_templates t ON t.id = p.template_id
WHERE t.user_id = p.creator_id OR EXISTS (
  SELECT 1 FROM workout_template_shares s JOIN friendships f ON f.id = s.friendship_id
  WHERE s.template_id = t.id AND f.status = 'ACCEPTED'
    AND ((f.sender_id = p.creator_id AND f.receiver_id = t.user_id)
      OR (f.receiver_id = p.creator_id AND f.sender_id = t.user_id))
);
