import { sql } from "drizzle-orm";
import { workoutTemplates } from "../database/schema";

export function canReadTemplate(userId: string) {
  return sql`(${workoutTemplates.userId} = ${userId} OR EXISTS (
    SELECT 1 FROM workout_template_shares s
    JOIN friendships f ON f.id = s.friendship_id
    WHERE s.template_id = ${workoutTemplates.id} AND f.status = 'ACCEPTED'
      AND ((f.sender_id = ${userId} AND f.receiver_id = ${workoutTemplates.userId})
        OR (f.receiver_id = ${userId} AND f.sender_id = ${workoutTemplates.userId}))
  ))`;
}
