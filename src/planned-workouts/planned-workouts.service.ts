import { notify } from "../notifications/notifications";
import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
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
export class PlannedWorkoutsService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;

  onModuleInit() {
    const cleanup = () => this.purgeExpired().catch(error => Logger.error(error, "Plan expiry"));
    void cleanup();
    this.timer = setInterval(cleanup, 60_000);
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async purgeExpired() {
    await this.db.pool.query("DELETE FROM planned_workouts WHERE ends_at <= now()");
  }

  constructor(private readonly db: DatabaseService) {}

  async upcoming(userId: string): Promise<PlanDto[]> {
    return this.read(this.db.db, userId);
  }

  async today(userId: string) {
    return this.read(this.db.db, userId, undefined, true);
  }

  async getById(userId: string, id: string, db: Pick<Tx, "execute"> = this.db.db) {
    const [plan] = await this.read(db, userId, id);
    if (!plan) throw new AppException(ErrorCode.NOT_FOUND, 404);
    return plan;
  }

  private async read(db: Pick<Tx, "execute">, userId: string, id?: string, todayOnly = false): Promise<PlanDto[]> {
    const result = await db.execute(sql`
      SELECT p.id, p.creator_id AS "creatorId", p.name, p.description, mine.status,
        CASE WHEN p.creator_id = ${userId} THEN p.repeat_workout_id END AS "repeatWorkoutId",
        COALESCE((SELECT json_agg(json_build_object(
          'id',i.id,'exerciseId',i.exercise_id,'position',i.position,'setsCount',i.sets_count,
          'namePl',e.name_pl,'nameEn',e.name_en) ORDER BY i.position)
          FROM planned_workout_exercises i JOIN exercises e ON e.id = i.exercise_id
          WHERE i.plan_id = p.id), '[]'::json) AS exercises,
        workout_templates.id AS "templateId", workout_templates.name AS "templateName",
        (p.starts_at AT TIME ZONE 'Europe/Warsaw')::date = (now() AT TIME ZONE 'Europe/Warsaw')::date AS "isToday",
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
        ${todayOnly ? sql`AND mine.status='ACCEPTED'
          AND (p.starts_at AT TIME ZONE 'Europe/Warsaw')::date=(now() AT TIME ZONE 'Europe/Warsaw')::date` : sql.empty()}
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

  // Serialize invitations, acceptances and reschedules for the same people.
  // Lock in stable order before checking the other plans in a fresh snapshot.
  private async reserve(tx: Tx, planId: string, date: string, accepted: string[], pending: string[]) {
    const ids = [...new Set([...accepted, ...pending].map(id => id.toLowerCase()))].sort();
    for (const id of ids) await tx.execute(sql`SELECT pg_advisory_xact_lock(1, hashtext(${id}))`);
    const conflicts = await tx.execute(sql`
      SELECT 1 FROM planned_workout_members m JOIN planned_workouts p ON p.id=m.plan_id
      WHERE ${inArray(sql`m.user_id`, ids)} AND m.status='ACCEPTED' AND m.plan_id <> ${planId}
        AND p.ends_at > now() AND (p.starts_at AT TIME ZONE 'Europe/Warsaw')::date = ${date}::date
      LIMIT 1
    `);
    if (conflicts.rows.length) throw new AppException(ErrorCode.PLAN_DAY_BUSY, 409);
    if (!accepted.length) return;
    const declined = await tx.execute<{ plan: string; member: string; host: string }>(sql`
      UPDATE planned_workout_members m SET status='DECLINED' FROM planned_workouts p
      WHERE p.id=m.plan_id AND m.plan_id <> ${planId} AND m.status='PENDING'
        AND ${inArray(sql`m.user_id`, accepted)} AND p.ends_at > now()
        AND (p.starts_at AT TIME ZONE 'Europe/Warsaw')::date = ${date}::date
      RETURNING p.id AS plan, m.user_id AS member, p.creator_id AS host
    `);
    for (const row of declined.rows) await notify(tx, "planDeclined", row.member, row.host, row.plan);
  }

  async busyFriends(userId: string, date: string) {
    const result = await this.db.db.execute<{ id: string }>(sql`
      SELECT DISTINCT m.user_id AS id FROM planned_workout_members m
      JOIN planned_workouts p ON p.id=m.plan_id
      JOIN friendships f ON f.status='ACCEPTED' AND (
        (f.sender_id=${userId} AND f.receiver_id=m.user_id) OR
        (f.receiver_id=${userId} AND f.sender_id=m.user_id))
      WHERE m.status='ACCEPTED' AND p.ends_at>now()
        AND (p.starts_at AT TIME ZONE 'Europe/Warsaw')::date=${date}::date
    `);
    return result.rows.map(row => row.id);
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
      if (dto.participants?.length) await this.addMembers(tx, userId, plan.id, dto.participants, true);
      else await this.reserve(tx, plan.id, dto.date, [userId], []);
      return this.getById(userId, plan.id, tx);
    });
  }

  private mutate(userId: string, id: string, change: (tx: Tx) => Promise<void>) {
    return this.db.db.transaction(async tx => {
      const locked = await tx.execute(sql`
        SELECT id FROM planned_workouts WHERE id = ${id} AND creator_id = ${userId}
          AND ends_at > now() AND EXISTS (SELECT 1 FROM planned_workout_members
            WHERE plan_id=${id} AND user_id=${userId} AND status='ACCEPTED') FOR NO KEY UPDATE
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
        if (dto.date && dto.date !== current.date) {
          const ids = (status: string) => current.participants.filter(p => p.status === status).map(p => p.id);
          await this.reserve(tx, id, dto.date, ids("ACCEPTED"), ids("PENDING"));
        }
        Object.assign(changes, await this.schedule(tx, {
          date: dto.date ?? current.date, from: dto.from ?? current.from, to: dto.to ?? current.to,
        }));
      }
      if (Object.keys(changes).length)
        await tx.update(plannedWorkouts).set(changes).where(eq(plannedWorkouts.id, id));
      if (changes.startsAt) {
        const updated = await this.getById(userId, id, tx);
        for (const member of updated.participants)
          if (member.status !== "DECLINED") await notify(tx, "planChanged", userId, member.id, id);
      }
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

  private async addMembers(tx: Tx, userId: string, planId: string, participants: string[], creating = false) {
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
    const plan = await this.getById(userId, planId, tx);
    await this.reserve(tx, planId, plan.date, creating ? [userId] : [], ids);
    await tx.insert(members).values(ids.map(userId => ({ planId, userId, status: "PENDING" })))
      .onConflictDoUpdate({ target: [members.planId, members.userId], set: { status: "PENDING" } });
    for (const id of ids) await notify(tx, "planInvitation", userId, id, planId);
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
      if (deleted[0].status !== "DECLINED") await notify(tx, "planRemoved", userId, memberId, id);
    });
  }

  async respond(userId: string, planId: string, attending: boolean) {
    await this.db.db.transaction(async tx => {
      await tx.execute(sql`SELECT id FROM planned_workouts WHERE id=${planId} FOR NO KEY UPDATE`);
      const plan = await this.getById(userId, planId, tx);
      if (plan.status !== "PENDING") throw new AppException(ErrorCode.NOT_FOUND, 404);
      if (attending) await this.reserve(tx, planId, plan.date, [userId], []);
      const [updated] = await tx.update(members).set({ status: attending ? "ACCEPTED" : "DECLINED" })
        .where(and(eq(members.planId, planId), eq(members.userId, userId), eq(members.status, "PENDING"))).returning();
      if (!updated) throw new AppException(ErrorCode.NOT_FOUND, 404);
      await notify(tx, attending ? "planAccepted" : "planDeclined", userId, plan.creatorId, planId);
    });
  }

  async cancel(userId: string, id: string) {
    await this.db.db.transaction(async tx => {
      const locked = await tx.execute(sql`SELECT id FROM planned_workouts
        WHERE id=${id} AND creator_id=${userId} FOR UPDATE`);
      if (!locked.rows.length) throw new AppException(ErrorCode.NOT_FOUND, 404);
      const current = await tx.select().from(members).where(eq(members.planId, id));
      for (const member of current)
        if (["ACCEPTED", "PENDING"].includes(member.status))
          await notify(tx, "planCancelled", userId, member.userId, id);
      await tx.delete(plannedWorkouts).where(eq(plannedWorkouts.id, id));
    });
  }
}
