import { Injectable } from "@nestjs/common";
import { and, eq, inArray, sql } from "drizzle-orm";
import { avatarPath } from "../common/avatar";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import { DatabaseService } from "../database/database.service";
import { plannedWorkoutMembers, plannedWorkouts, workoutTemplates } from "../database/schema";
import { canReadTemplate } from "../workout-templates/template-access";
import { CreatePlanDto, PlanDto } from "./planned-workouts.dto";

@Injectable()
export class PlannedWorkoutsService {
  constructor(private readonly db: DatabaseService) {}

  async upcoming(userId: string): Promise<PlanDto[]> {
    const result = await this.db.db.execute(sql`
      SELECT p.id, p.creator_id AS "creatorId", p.name, mine.status,
        workout_templates.id AS "templateId", workout_templates.name AS "templateName",
        to_char(p.starts_at AT TIME ZONE 'Europe/Warsaw','YYYY-MM-DD') AS date,
        to_char(p.starts_at AT TIME ZONE 'Europe/Warsaw','HH24:MI') AS "from",
        to_char(p.ends_at AT TIME ZONE 'Europe/Warsaw','HH24:MI') AS "to",
        (SELECT json_agg(json_build_object('id',u.id,'username',u.username,'avatarUrl',u.avatar_url,'status',m.status)
          ORDER BY (u.id = p.creator_id) DESC, u.username)
         FROM planned_workout_members m JOIN users u ON u.id = m.user_id
         WHERE m.plan_id = p.id) AS participants
      FROM planned_workout_members mine JOIN planned_workouts p ON p.id = mine.plan_id
      LEFT JOIN workout_templates ON workout_templates.id = p.template_id AND ${canReadTemplate(userId)}
      WHERE mine.user_id = ${userId} AND mine.status IN ('PENDING','ACCEPTED')
        AND p.ends_at > now()
      ORDER BY p.created_at DESC, p.id DESC
    `);
    const plans = result.rows as unknown as PlanDto[];
    for (const plan of plans) {
      for (const member of plan.participants) member.avatarUrl = avatarPath(member.avatarUrl);
    }
    return plans;
  }

  async create(userId: string, dto: CreatePlanDto) {
    const ids = dto.participants.map(id => id.toLowerCase()).sort();
    if (ids.includes(userId) || new Set(ids).size !== ids.length || dto.from >= dto.to || dto.date < "0001-01-01")
      throw new AppException(ErrorCode.VALIDATION_ERROR);

    return this.db.db.transaction(async tx => {
      const friends = await tx.execute(sql`
        SELECT id FROM friendships WHERE status = 'ACCEPTED' AND
          ((sender_id = ${userId} AND ${inArray(sql`receiver_id`, ids)}) OR
           (receiver_id = ${userId} AND ${inArray(sql`sender_id`, ids)}))
        FOR SHARE
      `);
      if (friends.rows.length !== ids.length)
        throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_NOT_FRIEND);
      if (dto.templateId) {
        const [template] = await tx.select({ id: workoutTemplates.id }).from(workoutTemplates)
          .where(and(eq(workoutTemplates.id, dto.templateId), canReadTemplate(userId))).for("share");
        if (!template) throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
      }

      const start = dto.date + " " + dto.from;
      const end = dto.date + " " + dto.to;
      const result = await tx.execute(sql`
        INSERT INTO planned_workouts (creator_id,name,template_id,starts_at,ends_at)
        SELECT ${userId}, ${dto.name?.trim() || null}, ${dto.templateId || null}, a, b
        FROM (SELECT ${start}::timestamp AT TIME ZONE 'Europe/Warsaw' a,
                     ${end}::timestamp AT TIME ZONE 'Europe/Warsaw' b) times
        WHERE a > now() AND b > a
          AND a AT TIME ZONE 'Europe/Warsaw' = ${start}::timestamp
          AND b AT TIME ZONE 'Europe/Warsaw' = ${end}::timestamp
        RETURNING id
      `);
      const id = result.rows[0]?.id as string;
      if (!id) throw new AppException(ErrorCode.VALIDATION_ERROR);

      await tx.insert(plannedWorkoutMembers).values([
        { planId: id, userId, status: "ACCEPTED" },
        ...ids.map(userId => ({ planId: id, userId, status: "PENDING" })),
      ]);
      return { id };
    });
  }

  async respond(userId: string, planId: string, attending: boolean) {
    const result = await this.db.db.execute(sql`
      UPDATE planned_workout_members m SET status = ${attending ? "ACCEPTED" : "DECLINED"}
      FROM planned_workouts p WHERE p.id = m.plan_id AND p.ends_at > now()
        AND m.plan_id = ${planId} AND m.user_id = ${userId} AND m.status = 'PENDING'
      RETURNING m.plan_id
    `);
    if (!result.rows.length) throw new AppException(ErrorCode.NOT_FOUND, 404);
  }

  async cancel(userId: string, id: string) {
    const deleted = await this.db.db.delete(plannedWorkouts)
      .where(and(eq(plannedWorkouts.id, id), eq(plannedWorkouts.creatorId, userId))).returning();
    if (!deleted.length) throw new AppException(ErrorCode.NOT_FOUND, 404);
  }
}
