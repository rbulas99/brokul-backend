import { Injectable } from "@nestjs/common";
import { and, eq, inArray, sql } from "drizzle-orm";
import { avatarPath } from "../common/avatar";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import { DatabaseService } from "../database/database.service";
import { exercises, plannedWorkoutExercises as items, plannedWorkoutMembers as members, plannedWorkouts, workoutTemplateExercises, workoutTemplates } from "../database/schema";
import { canReadTemplate } from "../workout-templates/template-access";
import { CreatePlanDto, PlanDto, UpdatePlanDto } from "./planned-workouts.dto";

import { WorkoutTemplateExerciseDto, UpdateTemplateExerciseDto } from "../workout-templates/dto/workout-template-exercise.dto";
import { MAX_WORKOUT_PARTICIPANTS } from "../workouts/dto/create-workout.dto";
import { getWorkoutSource } from "../workouts/workout-source";

type Tx = Parameters<Parameters<DatabaseService["db"]["transaction"]>[0]>[0];
type Schedule = Pick<CreatePlanDto, "date" | "from" | "to">;

@Injectable()
export class PlannedWorkoutsService {
  constructor(private readonly db: DatabaseService) {}

  async upcoming(userId: string): Promise<PlanDto[]> {
    return this.read(this.db.db, userId);
  }

  async getById(userId: string, id: string, db: Pick<Tx, "execute"> = this.db.db) {
    const [plan] = await this.read(db, userId, id);
    if (!plan) throw new AppException(ErrorCode.NOT_FOUND, 404);
    return plan;
  }

  private async read(db: Pick<Tx, "execute">, userId: string, id?: string): Promise<PlanDto[]> {
    const result = await db.execute(sql`
      SELECT p.id, p.creator_id AS "creatorId", p.name, p.description, mine.status,
        CASE WHEN p.creator_id = ${userId} THEN p.repeat_workout_id END AS "repeatWorkoutId",
        COALESCE((SELECT json_agg(json_build_object(
          'id',i.id,'exerciseId',i.exercise_id,'position',i.position,'setsCount',i.sets_count,
          'namePl',e.name_pl,'nameEn',e.name_en) ORDER BY i.position)
          FROM planned_workout_exercises i JOIN exercises e ON e.id = i.exercise_id
          WHERE i.plan_id = p.id), '[]'::json) AS exercises,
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
        AND p.ends_at > now() ${id ? sql`AND p.id = ${id}` : sql.empty()}
      ORDER BY p.created_at DESC, p.id DESC
    `);
    const plans = result.rows as unknown as PlanDto[];
    for (const plan of plans) {
      for (const member of plan.participants) member.avatarUrl = avatarPath(member.avatarUrl);
    }
    return plans;
  }

  private async schedule(tx: Tx, { date, from, to }: Schedule) {
    if (date < "0001-01-01" || from >= to) throw new AppException(ErrorCode.VALIDATION_ERROR);
    const start = date + " " + from;
    const end = date + " " + to;
    const result = await tx.execute<{ startsAt: string; endsAt: string }>(sql`
      SELECT a AS "startsAt", b AS "endsAt"
      FROM (SELECT ${start}::timestamp AT TIME ZONE 'Europe/Warsaw' a,
                   ${end}::timestamp AT TIME ZONE 'Europe/Warsaw' b) times
      WHERE a > now() AND b > a
        AND a AT TIME ZONE 'Europe/Warsaw' = ${start}::timestamp
        AND b AT TIME ZONE 'Europe/Warsaw' = ${end}::timestamp
    `);
    if (!result.rows.length) throw new AppException(ErrorCode.VALIDATION_ERROR);
    const { startsAt, endsAt } = result.rows[0];
    return { startsAt: new Date(startsAt), endsAt: new Date(endsAt) };
  }

  private async source(tx: Tx, userId: string, dto: CreatePlanDto) {
    if ((dto.repeatParticipantId && !dto.repeatWorkoutId) ||
        (dto.templateId && dto.repeatWorkoutId) ||
        (dto.exercises?.length && (dto.templateId || dto.repeatWorkoutId)))
      throw new AppException(ErrorCode.VALIDATION_ERROR);

    if (dto.repeatWorkoutId) {
      const { blocks } = await getWorkoutSource(tx, userId, dto.repeatWorkoutId, dto.repeatParticipantId);
      return blocks.map(row => ({ exerciseId: row.exercise_id, setsCount: row.sets_count }));
    }
    if (!dto.templateId) return dto.exercises ?? [];
    const [template] = await tx.select({ id: workoutTemplates.id }).from(workoutTemplates)
      .where(and(eq(workoutTemplates.id, dto.templateId), canReadTemplate(userId))).for("share");
    if (!template) throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
    return tx.select({
      exerciseId: workoutTemplateExercises.exerciseId,
      setsCount: workoutTemplateExercises.setsCount,
    }).from(workoutTemplateExercises).where(eq(workoutTemplateExercises.templateId, template.id))
      .orderBy(workoutTemplateExercises.position);
  }

  private async validateExercises(tx: Tx, ids: string[]) {
    const unique = [...new Set(ids.map(id => id.toLowerCase()))];
    const rows = await tx.select({ removed: exercises.isRemoved }).from(exercises)
      .where(inArray(exercises.id, unique)).for("share");
    if (rows.length !== unique.length) throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    if (rows.some(row => row.removed)) throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE);
  }

  private async insertExercises(tx: Tx, planId: string, list: WorkoutTemplateExerciseDto[], offset = 0) {
    if (!list.length) return;
    await this.validateExercises(tx, list.map(item => item.exerciseId));
    await tx.insert(items).values(list.map(({ exerciseId, setsCount }, index) => ({
      planId, exerciseId, setsCount, position: offset + index + 1,
    })));
  }

  async create(userId: string, dto: CreatePlanDto) {
    return this.db.db.transaction(async tx => {
      const times = await this.schedule(tx, dto);
      const list = await this.source(tx, userId, dto);
      const values = {
        creatorId: userId, name: dto.name.trim(), description: dto.description?.trim() || null,
        templateId: dto.templateId, repeatWorkoutId: dto.repeatWorkoutId, ...times,
      };
      const [plan] = await tx.insert(plannedWorkouts).values(values).returning();
      await tx.insert(members).values({ planId: plan.id, userId, status: "ACCEPTED" });
      await this.insertExercises(tx, plan.id, list);
      if (dto.participants?.length) await this.addMembers(tx, userId, plan.id, dto.participants);
      return this.getById(userId, plan.id, tx);
    });
  }

  private mutate(userId: string, id: string, change: (tx: Tx) => Promise<void>) {
    return this.db.db.transaction(async tx => {
      const locked = await tx.execute(sql`
        SELECT id FROM planned_workouts WHERE id = ${id} AND creator_id = ${userId}
          AND ends_at > now() FOR UPDATE
      `);
      if (!locked.rows.length) throw new AppException(ErrorCode.NOT_FOUND, 404);
      await change(tx);
      return this.getById(userId, id, tx);
    });
  }

  update(userId: string, id: string, dto: UpdatePlanDto) {
    return this.mutate(userId, id, async tx => {
      const changes: Partial<typeof plannedWorkouts.$inferSelect> = {};
      if (dto.name !== undefined) changes.name = dto.name.trim();
      if (dto.description !== undefined) changes.description = dto.description?.trim() || null;
      if (dto.date || dto.from || dto.to) {
        const current = await this.getById(userId, id, tx);
        Object.assign(changes, await this.schedule(tx, {
          date: dto.date ?? current.date, from: dto.from ?? current.from, to: dto.to ?? current.to,
        }));
      }
      if (Object.keys(changes).length)
        await tx.update(plannedWorkouts).set(changes).where(eq(plannedWorkouts.id, id));
      if (dto.exercises) {
        await tx.delete(items).where(eq(items.planId, id));
        await this.insertExercises(tx, id, dto.exercises);
      }
    });
  }

  addExercise(userId: string, id: string, dto: WorkoutTemplateExerciseDto) {
    return this.mutate(userId, id, async tx => {
      const [last] = await tx.select({ pos: sql<number>`coalesce(max(position),0)` })
        .from(items).where(eq(items.planId, id));
      await this.insertExercises(tx, id, [dto], last.pos);
    });
  }

  updateExercise(userId: string, id: string, itemId: string, dto: UpdateTemplateExerciseDto) {
    return this.mutate(userId, id, async tx => {
      if (dto.exerciseId) await this.validateExercises(tx, [dto.exerciseId]);
      const updated = await tx.update(items).set({ exerciseId: dto.exerciseId, setsCount: dto.setsCount } as Partial<typeof items.$inferSelect>)
        .where(and(eq(items.planId, id), eq(items.id, itemId))).returning();
      if (!updated.length) throw new AppException(ErrorCode.WORKOUT_BLOCK_EXERCISE_NOT_FOUND, 404);
    });
  }

  removeExercise(userId: string, id: string, itemId: string) {
    return this.mutate(userId, id, async tx => {
      const [removed] = await tx.delete(items)
        .where(and(eq(items.planId, id), eq(items.id, itemId))).returning();
      if (!removed) throw new AppException(ErrorCode.WORKOUT_BLOCK_EXERCISE_NOT_FOUND, 404);
      // Avoid transient unique position collisions when closing the gap.
      await tx.execute(sql`UPDATE planned_workout_exercises SET position = -position
        WHERE plan_id = ${id} AND position > ${removed.position}`);
      await tx.execute(sql`UPDATE planned_workout_exercises SET position = -position - 1
        WHERE plan_id = ${id} AND position < 0`);
    });
  }

  private async addMembers(tx: Tx, userId: string, planId: string, participants: string[]) {
    const ids = participants.map(id => id.toLowerCase()).sort();
    if (ids.includes(userId.toLowerCase()) || new Set(ids).size !== ids.length)
      throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_INVALID);
    const current = await tx.select().from(members).where(eq(members.planId, planId));
    const active = current.filter(row => ["ACCEPTED", "PENDING"].includes(row.status));
    if (active.some(row => ids.includes(row.userId)))
      throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_DUPLICATE);
    if (active.length + ids.length > MAX_WORKOUT_PARTICIPANTS)
      throw new AppException(ErrorCode.WORKOUT_TOO_MANY_PARTICIPANTS);
    const friends = await tx.execute(sql`
      SELECT id FROM friendships WHERE status = 'ACCEPTED' AND
        ((sender_id = ${userId} AND ${inArray(sql`receiver_id`, ids)}) OR
         (receiver_id = ${userId} AND ${inArray(sql`sender_id`, ids)}))
      FOR SHARE
    `);
    if (friends.rows.length !== ids.length)
      throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_NOT_FRIEND);
    await tx.insert(members).values(ids.map(userId => ({ planId, userId, status: "PENDING" })))
      .onConflictDoUpdate({ target: [members.planId, members.userId], set: { status: "PENDING" } });
  }

  invite(userId: string, id: string, participants: string[]) {
    return this.mutate(userId, id, tx => this.addMembers(tx, userId, id, participants));
  }

  removeMember(userId: string, id: string, memberId: string) {
    return this.mutate(userId, id, async tx => {
      if (memberId.toLowerCase() === userId.toLowerCase())
        throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_INVALID);
      const deleted = await tx.delete(members)
        .where(and(eq(members.planId, id), eq(members.userId, memberId))).returning();
      if (!deleted.length) throw new AppException(ErrorCode.NOT_FOUND, 404);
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
