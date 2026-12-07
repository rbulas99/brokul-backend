import { Injectable } from "@nestjs/common";
import { and, asc, count, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import {
  exercises,
  friendships,
  users,
  workoutBlockExercises,
  workoutBlocks,
  workoutExerciseSets,
  workoutParticipants,
  workouts,
} from "../database/schema";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import {
  createPaginationMeta,
  normalizePagination,
  PaginationMeta,
} from "../common/pagination/pagination";
import { BodyPart, isBodyPart } from "./body-part";
import { AdminListExercisesDto, ListExercisesDto } from "./dto/list-exercises.dto";
import { ListExerciseHistoryDto } from "./dto/list-exercise-history.dto";
import { CreateExerciseDto } from "./dto/create-exercise.dto";
import { UpdateExerciseDto } from "./dto/update-exercise.dto";
import { WorkoutStatus } from "../workouts/workout-status";
import { FriendshipStatus } from "../friends/friendship-status";

export type ExerciseRecord = typeof exercises.$inferSelect;

export type ListExercisesResult = {
  items: ExerciseRecord[];
  meta: PaginationMeta;
};

@Injectable()
export class ExercisesService {
  constructor(private readonly db: DatabaseService) {}

  async listForUser(query: ListExercisesDto): Promise<ListExercisesResult> {
    return this.list(query, false);
  }

  async listForAdmin(
    query: AdminListExercisesDto,
  ): Promise<ListExercisesResult> {
    return this.list(query, Boolean(query.includeRemoved));
  }

  async findForUser(id: string) {
    const exercise = await this.findById(id);
    if (!exercise || exercise.isRemoved) {
      throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    }
    return exercise;
  }

  async findForAdmin(id: string) {
    const exercise = await this.findById(id);
    if (!exercise) throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    return exercise;
  }

  async history(currentUserId: string, exerciseId: string, query: ListExerciseHistoryDto) {
    await this.findForUser(exerciseId);
    const pagination = normalizePagination(query);

    const workoutRows = await this.db.db.execute(sql`
      SELECT DISTINCT
        w.id,
        w.name,
        w.completed_at,
        w.started_at,
        w.created_at
      FROM workouts w
      JOIN workout_participants wp
        ON wp.workout_id = w.id
        AND wp.user_id = ${currentUserId}
      JOIN workout_blocks wb ON wb.workout_id = w.id
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ${currentUserId}
        AND wbe.exercise_id = ${exerciseId}
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE w.status = ${WorkoutStatus.COMPLETED}
      AND num_nonnulls(wes.reps, wes.weight, wes.duration_seconds) > 0
      ORDER BY w.completed_at DESC NULLS LAST,
        w.started_at DESC NULLS LAST,
        w.created_at DESC
      LIMIT ${pagination.limit}
      OFFSET ${pagination.offset}
    `);

    const totalResult = await this.db.db.execute(sql`
      SELECT COUNT(DISTINCT w.id)::int AS total_count
      FROM workouts w
      JOIN workout_participants wp
        ON wp.workout_id = w.id
        AND wp.user_id = ${currentUserId}
      JOIN workout_blocks wb ON wb.workout_id = w.id
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ${currentUserId}
        AND wbe.exercise_id = ${exerciseId}
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE w.status = ${WorkoutStatus.COMPLETED}
      AND num_nonnulls(wes.reps, wes.weight, wes.duration_seconds) > 0
    `);

    const items = await Promise.all(
      getRows(workoutRows).map(async (workout) => ({
        workoutId: workout.id,
        workoutName: workout.name,
        completedAt: workout.completed_at,
        sets: await this.getExerciseSetsForWorkout(
          currentUserId,
          exerciseId,
          workout.id,
        ),
      })),
    );

    return {
      items,
      meta: createPaginationMeta(
        pagination.page,
        pagination.limit,
        Number(getRows(totalResult)[0]?.total_count ?? 0),
      ),
    };
  }

  async ranking(currentUserId: string, exerciseId: string) {
    await this.findForUser(exerciseId);

    const result = await this.db.db.execute(sql`
      WITH friends AS (
        SELECT
          CASE
            WHEN sender_id = ${currentUserId} THEN receiver_id
            ELSE sender_id
          END AS user_id
        FROM friendships
        WHERE status = ${FriendshipStatus.ACCEPTED}
        AND (sender_id = ${currentUserId} OR receiver_id = ${currentUserId})
      ),
      ranked AS (
        SELECT
          u.id AS user_id,
          u.username,
          w.id AS workout_id,
          w.name AS workout_name,
          w.completed_at,
          wes.reps,
          wes.weight,
          ROUND((wes.weight::numeric * (1 + (wes.reps::numeric / 30))), 2) AS one_rep_max,
          ROW_NUMBER() OVER (
            PARTITION BY u.id
            ORDER BY (wes.weight::numeric * (1 + (wes.reps::numeric / 30))) DESC,
              w.completed_at DESC NULLS LAST,
              wes.created_at DESC
          ) AS per_user_rank
        FROM friends f
        JOIN users u ON u.id = f.user_id
        JOIN workout_participants wp ON wp.user_id = u.id
        JOIN workouts w
          ON w.id = wp.workout_id
          AND w.status = ${WorkoutStatus.COMPLETED}
        JOIN workout_blocks wb ON wb.workout_id = w.id
        JOIN workout_block_exercises wbe
          ON wbe.block_id = wb.id
          AND wbe.user_id = u.id
          AND wbe.exercise_id = ${exerciseId}
        JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
        WHERE wes.weight IS NOT NULL
        AND wes.reps IS NOT NULL
        AND wes.reps > 0
      )
      SELECT
        user_id,
        username,
        workout_id,
        workout_name,
        completed_at,
        reps,
        weight,
        one_rep_max
      FROM ranked
      WHERE per_user_rank = 1
      ORDER BY one_rep_max DESC, username ASC
      LIMIT 10
    `);

    return getRows(result).map((row) => ({
      userId: row.user_id,
      username: row.username,
      oneRepMax: Number(row.one_rep_max),
      weight: Number(row.weight),
      reps: Number(row.reps),
      workoutId: row.workout_id,
      workoutName: row.workout_name,
      completedAt: row.completed_at,
    }));
  }

  async create(dto: CreateExerciseDto) {
    const [created] = await this.db.db
      .insert(exercises)
      .values({
        namePl: dto.namePl,
        nameEn: dto.nameEn,
        descriptionPl: dto.descriptionPl ?? null,
        descriptionEn: dto.descriptionEn ?? null,
        bodyPart: dto.bodyPart,
        isBodyweight: dto.isBodyweight ?? false,
        isCardio: dto.isCardio ?? false,
      } as typeof exercises.$inferInsert)
      .returning();
    return created;
  }

  async update(id: string, dto: UpdateExerciseDto) {
    await this.findForAdmin(id);
    const [updated] = await this.db.db
      .update(exercises)
      .set({
        ...dto,
        updatedAt: new Date(),
      } as Partial<ExerciseRecord>)
      .where(eq(exercises.id, id))
      .returning();
    return updated;
  }

  async remove(id: string) {
    const exercise = await this.findForAdmin(id);
    if (exercise.isRemoved) {
      throw new AppException(ErrorCode.EXERCISE_ALREADY_REMOVED, 400);
    }

    await this.db.db
      .update(exercises)
      .set({
        isRemoved: true,
        removedAt: new Date(),
        updatedAt: new Date(),
      } as Partial<ExerciseRecord>)
      .where(eq(exercises.id, id))
      .execute();
  }

  async restore(id: string) {
    const exercise = await this.findForAdmin(id);
    if (!exercise.isRemoved) {
      throw new AppException(ErrorCode.EXERCISE_NOT_REMOVED, 400);
    }

    const [restored] = await this.db.db
      .update(exercises)
      .set({
        isRemoved: false,
        removedAt: null,
        updatedAt: new Date(),
      } as Partial<ExerciseRecord>)
      .where(eq(exercises.id, id))
      .returning();
    return restored;
  }

  private async list(query: ListExercisesDto, includeRemoved: boolean) {
    const pagination = normalizePagination(query);
    const where = this.buildFilters(query, includeRemoved);

    const items = await this.db.db
      .select()
      .from(exercises)
      .where(where)
      .orderBy(asc(exercises.nameEn))
      .limit(pagination.limit)
      .offset(pagination.offset);

    const totalRows = await this.db.db
      .select({ value: count() })
      .from(exercises)
      .where(where);
    const totalCount = Number(totalRows[0]?.value ?? 0);

    return {
      items,
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  private async findById(id: string) {
    const rows = await this.db.db
      .select()
      .from(exercises)
      .where(eq(exercises.id, id))
      .limit(1);
    return rows[0];
  }

  private async getExerciseSetsForWorkout(
    currentUserId: string,
    exerciseId: string,
    workoutId: string,
  ) {
    const result = await this.db.db.execute(sql`
      SELECT
        wes.id,
        wes.position,
        wes.reps,
        wes.weight,
        wes.duration_seconds,
        wes.is_warming
      FROM workout_blocks wb
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ${currentUserId}
        AND wbe.exercise_id = ${exerciseId}
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE wb.workout_id = ${workoutId}
      AND num_nonnulls(wes.reps, wes.weight, wes.duration_seconds) > 0
      ORDER BY wb.position ASC, wes.position ASC
    `);

    return getRows(result).map((row) => ({
      id: row.id,
      position: row.position,
      reps: row.reps ?? null,
      weight: row.weight === null || row.weight === undefined ? null : Number(row.weight),
      durationSeconds: row.duration_seconds ?? null,
      isWarming: row.is_warming ?? false,
    }));
  }

  private buildFilters(query: ListExercisesDto, includeRemoved: boolean) {
    const conditions = [];

    if (!includeRemoved) {
      conditions.push(eq(exercises.isRemoved, false));
    }

    const search = query.search?.trim();
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(ilike(exercises.namePl, pattern), ilike(exercises.nameEn, pattern)),
      );
    }

    const bodyParts = this.parseBodyParts(query.bodyParts);
    if (bodyParts.length > 0) {
      conditions.push(inArray(exercises.bodyPart, bodyParts));
    }

    if (query.isBodyweight !== undefined) {
      conditions.push(eq(exercises.isBodyweight, query.isBodyweight));
    }

    if (query.isCardio !== undefined) {
      conditions.push(eq(exercises.isCardio, query.isCardio));
    }

    return conditions.length > 0 ? and(...conditions) : sql`true`;
  }

  private parseBodyParts(value?: string): BodyPart[] {
    if (!value) return [];

    const parsed = value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    if (parsed.some((part) => !isBodyPart(part))) {
      throw new AppException(ErrorCode.EXERCISE_INVALID_BODY_PART, 400);
    }

    return parsed as BodyPart[];
  }
}

function getRows(result: any): any[] {
  return Array.isArray(result) ? result : result.rows ?? [];
}
