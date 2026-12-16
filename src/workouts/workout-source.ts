import { maskWorkoutName } from "./workout-name";
import { sql } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";

type SourceBlock = {
  name: string;
  show_name: boolean;
  assignment_id: string;
  exercise_id: string;
  is_removed: boolean;
  sets_count: number;
};

// Copy only one participant's exercises, never the entire group or its private notes.
export async function getWorkoutSource(
  db: Pick<DatabaseService["db"], "execute">,
  userId: string,
  workoutId: string,
  participantId?: string,
  allowOwnActive = false,
) {
  const result = await db.execute<SourceBlock>(sql`
    SELECT w.name, (p.user_id = ${userId} OR u.show_workout_names_to_friends) AS show_name,
           a.id AS assignment_id, a.exercise_id, e.is_removed,
           (SELECT count(*)::int FROM workout_exercise_sets s
            WHERE s.workout_block_exercise_id = a.id) AS sets_count
    FROM workouts w
    JOIN workout_participants p ON p.workout_id = w.id
    JOIN users u ON u.id = p.user_id
    LEFT JOIN workout_blocks b ON b.workout_id = w.id
    LEFT JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = p.user_id
    LEFT JOIN exercises e ON e.id = a.exercise_id
    WHERE w.id = ${workoutId}
      AND p.user_id = COALESCE(${participantId ?? null}::uuid,
        (SELECT user_id FROM workout_participants WHERE workout_id = w.id AND user_id = ${userId}),
        w.created_by)
      AND (w.status = 'COMPLETED' OR (${allowOwnActive} AND w.status = 'ACTIVE' AND p.user_id = ${userId}))
      AND (p.user_id = ${userId} OR EXISTS (
        SELECT 1 FROM friendships f
        WHERE f.status = 'ACCEPTED'
          AND ((f.sender_id = ${userId} AND f.receiver_id = p.user_id)
            OR (f.receiver_id = ${userId} AND f.sender_id = p.user_id))
      ))
    ORDER BY b.position
  `);
  if (!result.rows.length) throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
  const blocks = result.rows.filter(row => row.assignment_id);
  if (!blocks.length) throw new AppException(ErrorCode.WORKOUT_NO_EXERCISES, 400);
  const first = blocks[0];
  return { name: first.show_name ? first.name : maskWorkoutName(first.name), blocks };
}
