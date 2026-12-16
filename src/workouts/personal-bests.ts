import { sql, SQL } from "drizzle-orm";
import { WorkoutStatus } from "./workout-status";

// Compare 30 × estimated 1RM in PostgreSQL numeric precision, so ties stay ties.
// Filter by workout/page only after computing the running maximum.
export function scoredSets(scope: SQL, currentWorkoutId?: string) {
  const active = currentWorkoutId
    ? sql`OR (w.id = ${currentWorkoutId} AND w.status = ${WorkoutStatus.ACTIVE})`
    : sql``;
  return sql`
    SELECT recorded.*,
      COALESCE(score > COALESCE(MAX(score) OVER (
        PARTITION BY user_id, exercise_id
        ORDER BY active, completed_at, started_at, workout_created_at,
          workout_id, block_position, position
        ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING
      ), 0), false) AS is_pb
    FROM (
      SELECT wes.*, wbe.user_id, wbe.exercise_id, wb.position AS block_position,
        w.id AS workout_id, w.completed_at, w.started_at,
        w.created_at AS workout_created_at, w.status = ${WorkoutStatus.ACTIVE} AS active,
        CASE WHEN NOT wes.is_warming AND wes.reps > 0 AND wes.weight > 0
          THEN wes.weight * (30::numeric + wes.reps) END AS score
      FROM workout_block_exercises wbe
      JOIN workout_blocks wb ON wb.id = wbe.block_id
      JOIN workouts w ON w.id = wb.workout_id
      JOIN workout_participants wp ON wp.workout_id = w.id AND wp.user_id = wbe.user_id
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE (w.status = ${WorkoutStatus.COMPLETED} ${active})
        AND NOT wes.is_prefilled
        AND num_nonnulls(wes.reps, wes.weight, wes.duration_seconds) > 0
        AND (${scope})
    ) recorded
  `;
}
