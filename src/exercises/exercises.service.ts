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
import {
  AdminListExercisesDto,
  ListExercisesDto,
} from "./dto/list-exercises.dto";
import { ListExerciseHistoryDto } from "./dto/list-exercise-history.dto";
import { CreateExerciseDto } from "./dto/create-exercise.dto";
import { UpdateExerciseDto } from "./dto/update-exercise.dto";
import { WorkoutStatus } from "../workouts/workout-status";
import { FriendshipStatus } from "../friends/friendship-status";
import { wilksCoefficient } from "../common/scoring/wilks";
import { RankingMetric } from "./ranking-metric";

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

  async history(
    currentUserId: string,
    exerciseId: string,
    query: ListExerciseHistoryDto,
  ) {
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

  async ranking(
    currentUserId: string,
    exerciseId: string,
    metric: RankingMetric = RankingMetric.ONE_REP_MAX,
  ) {
    await this.findForUser(exerciseId);

    const oneRepMax = sql`(wes.weight::numeric * (1 + wes.reps::numeric / 30))`;
    const useWilks = metric === RankingMetric.WILKS;
    const points = useWilks
      ? sql`${oneRepMax} * (${wilksCoefficient(sql`u.wilks_category`, sql`body_weight.weight`)})`
      : oneRepMax;
    const bodyWeightJoin = useWilks
      ? sql`
          LEFT JOIN LATERAL (
            SELECT weight
            FROM user_weights
            WHERE user_id = u.id AND u.wilks_category IS NOT NULL
            ORDER BY date DESC
            LIMIT 1
          ) body_weight ON TRUE
        `
      : sql.empty();

    const result = await this.db.db.execute(sql`
      WITH ranking_users AS (
        SELECT ${currentUserId}::uuid AS user_id
        UNION
        SELECT
          CASE
            WHEN sender_id = ${currentUserId} THEN receiver_id
            ELSE sender_id
          END AS user_id
        FROM friendships
        WHERE status = ${FriendshipStatus.ACCEPTED}
        AND (sender_id = ${currentUserId} OR receiver_id = ${currentUserId})
      ),
      scored_sets AS (
        SELECT
          u.id AS user_id,
          u.username,
          u.show_workout_names_to_friends,
          w.id AS workout_id,
          w.name AS workout_name,
          w.completed_at,
          wes.created_at AS set_created_at,
          wes.reps,
          wes.weight,
          ${oneRepMax} AS one_rep_max,
          ${points} AS points
        FROM ranking_users ru
        JOIN users u ON u.id = ru.user_id
        ${bodyWeightJoin}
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
      ),
      best_per_user AS (
        SELECT DISTINCT ON (user_id)
          user_id, username, show_workout_names_to_friends, workout_id, workout_name, completed_at, reps, weight,
          ROUND(one_rep_max, 2) AS one_rep_max,
          ROUND(points, 2) AS points
        FROM scored_sets
        WHERE points IS NOT NULL OR user_id = ${currentUserId}
        ORDER BY user_id, scored_sets.points DESC NULLS LAST, scored_sets.one_rep_max DESC,
          completed_at DESC NULLS LAST, set_created_at DESC
      ),
      best_results AS (
        SELECT *, ROW_NUMBER() OVER (
          PARTITION BY user_id = ${currentUserId}
          ORDER BY points DESC NULLS LAST, username ASC
        ) AS group_rank
        FROM best_per_user
      )
      SELECT
        user_id,
        username,
        show_workout_names_to_friends,
        workout_id,
        workout_name,
        completed_at,
        reps,
        weight,
        one_rep_max,
        points
      FROM best_results
      WHERE user_id = ${currentUserId} OR group_rank <= 10
      ORDER BY points DESC NULLS LAST, username ASC
    `);

    return getRows(result).map((row) => ({
      userId: row.user_id,
      username: row.username,
      oneRepMax: Number(row.one_rep_max),
      points: row.points === null ? null : Number(row.points),
      weight: Number(row.weight),
      reps: Number(row.reps),
      workoutId: row.workout_id,
      workoutName:
        row.user_id === currentUserId || row.show_workout_names_to_friends
          ? row.workout_name
          : "Trening",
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
        allowWeightIncrement: dto.allowWeightIncrement ?? false,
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
        allowWeightIncrement: dto.allowWeightIncrement ?? undefined,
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
        w.id AS workout_id,
        wes.id,
        wes.position,
        wes.reps,
        wes.weight,
        wes.duration_seconds,
        wes.is_warming,
        wb.position AS block_position,
        w.completed_at,
        w.started_at,
        w.created_at
      FROM workouts w
      JOIN workout_blocks wb ON wb.workout_id = w.id
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ${currentUserId}
        AND wbe.exercise_id = ${exerciseId}
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE w.status = ${WorkoutStatus.COMPLETED}
      AND wes.reps IS NOT NULL
      AND wes.weight IS NOT NULL
      AND wes.is_warming = false
      ORDER BY w.completed_at ASC NULLS LAST,
        w.started_at ASC NULLS LAST,
        w.created_at ASC,
        wb.position ASC,
        wes.position ASC
    `);

    let best = 0;
    const setsByWorkout = new Map<string, any[]>();
    for (const row of getRows(result)) {
      const estimated = row.is_warming
        ? null
        : estimatedOneRepMax(row.reps, row.weight);
      const isPb = estimated !== null && estimated > best;
      if (isPb) best = estimated as number;

      const set = {
        id: row.id,
        position: row.position,
        reps: row.reps === null ? null : Number(row.reps),
        weight: row.weight === null ? null : Number(row.weight),
        durationSeconds:
          row.duration_seconds === null ? null : Number(row.duration_seconds),
        isWarming: row.is_warming,
        isPb,
      };
      const workoutSets = setsByWorkout.get(String(row.workout_id)) ?? [];
      workoutSets.push(set);
      setsByWorkout.set(String(row.workout_id), workoutSets);
    }

    return setsByWorkout.get(workoutId) ?? [];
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
  return Array.isArray(result) ? result : (result.rows ?? []);
}

function estimatedOneRepMax(
  reps: number | string | null,
  weight: number | string | null,
) {
  if (reps === null || weight === null) return null;
  const parsedReps = Number(reps);
  const parsedWeight = Number(weight);
  if (!Number.isFinite(parsedReps) || parsedReps <= 0) return null;
  if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) return null;
  return parsedWeight * (1 + parsedReps / 30);
}
