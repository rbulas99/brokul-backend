import { sql } from "drizzle-orm";
import { avatarPath } from "../common/avatar";

// Apply to a page of workouts aliased as w, independently of any exercise filter.
export function historySummaryColumns(userId: string, viewerId?: string) {
  const visibility = viewerId ? sql`
    AND (
      EXISTS (SELECT 1 FROM workout_participants mine
        WHERE mine.workout_id = w.id AND mine.user_id = ${viewerId})
      OR EXISTS (
        SELECT 1 FROM friendships f WHERE f.status = 'ACCEPTED'
          AND ((f.sender_id = ${viewerId} AND f.receiver_id = p.user_id)
            OR (f.receiver_id = ${viewerId} AND f.sender_id = p.user_id))
      )
    )
  ` : sql``;
  return sql`
    CASE WHEN w.started_at <= w.completed_at
      THEN floor(extract(epoch FROM w.completed_at - w.started_at))::int
    END AS duration_seconds,
    (
      SELECT json_build_object(
        'exerciseCount', count(DISTINCT a.exercise_id)::int,
        'setCount', count(*)::int
      )
      FROM workout_blocks b
      JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = ${userId}
      JOIN workout_exercise_sets s ON s.workout_block_exercise_id = a.id
      WHERE b.workout_id = w.id AND NOT s.is_prefilled
        AND num_nonnulls(s.reps, s.weight, s.duration_seconds) > 0
    ) AS counts,
    (
      SELECT json_agg(json_build_object(
        'id', u.id, 'username', u.username, 'avatarUrl', u.avatar_url
      ) ORDER BY p.joined_at, u.id)
      FROM workout_participants p JOIN users u ON u.id = p.user_id
      WHERE p.workout_id = w.id ${visibility}
    ) AS participants
  `;
}

export function toHistorySummary(row: {
  started_at: Date | null;
  completed_at: Date | null;
  duration_seconds: number | null;
  counts: { exerciseCount: number; setCount: number };
  participants: { id: string; username: string; avatarUrl: string | null }[];
}) {
  return {
    startedAt: row.started_at,
    completedAt: row.completed_at,
    durationSeconds: row.duration_seconds,
    ...row.counts,
    participants: (row.participants ?? []).map(person => ({
      ...person,
      avatarUrl: avatarPath(person.avatarUrl),
    })),
  };
}
