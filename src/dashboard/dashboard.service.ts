import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { avatarPath } from "../common/avatar";
import type { ExerciseRankingResponseDto } from "../exercises/dto/exercise-ranking-response.dto";
import { DatabaseService } from "../database/database.service";
import { FriendshipStatus } from "../friends/friendship-status";
import { scoredSets } from "../workouts/personal-bests";
import { WorkoutStatus } from "../workouts/workout-status";
import { ExercisesService } from "../exercises/exercises.service";
import { RankingMetric } from "../exercises/ranking-metric";
import {
  createPaginationMeta,
  normalizePagination,
  PaginationMeta,
} from "../common/pagination/pagination";
import { ListDashboardDto } from "./dto/list-dashboard.dto";
import { DashboardItemType } from "./responses/dashboard.response";

const RECENCY_DAYS = 30;
const RANKING_INTERVAL = 5;

type DashboardItem = {
  type: DashboardItemType;
  occurredAt: Date | null;
  priority: number;
  friend?: {
    id: string;
    username: string;
    avatarUrl: string;
  };
  exercise?: {
    id: string;
    namePl: string;
    nameEn: string;
  };
  workout?: {
    id: string;
    name: string;
    completedAt: Date | null;
    exerciseCount?: number;
    durationSeconds?: number | null;
  };
  set?: {
    id: string;
    weight: number;
    reps: number;
    estimatedOneRepMax: number;
  };
  ranking?: ExerciseRankingResponseDto[];
  weeklySummary?: {
    workoutCount: number;
    participants: Array<{
      id: string;
      username: string;
      avatarUrl: string;
    }>;
    favoriteExercise?: {
      id: string;
      namePl: string;
      nameEn: string;
    };
    favoriteExerciseSetCount?: number;
    periodStart: Date;
    periodEnd: Date;
  };
};

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DatabaseService,
    private readonly exercises: ExercisesService,
  ) {}

  async list(
    currentUserId: string,
    query: ListDashboardDto,
  ): Promise<{ items: DashboardItem[]; meta: PaginationMeta }> {
    const pagination = normalizePagination(query);
    const cutoff = new Date(Date.now() - RECENCY_DAYS * 24 * 60 * 60 * 1000);

    const [avatars, rankings, workouts, personalBests, weeklySummary] =
      await Promise.all([
        this.getRecentAvatarUpdates(currentUserId, cutoff),
        this.getDailyRankings(currentUserId, cutoff),
        this.getRecentCompletedWorkouts(currentUserId, cutoff),
        this.getRecentPersonalBests(currentUserId, cutoff),
        this.getWeeklySummary(currentUserId),
      ]);

    const events = [
      ...avatars,
      ...(weeklySummary ? [weeklySummary] : []),
      ...workouts,
      ...personalBests,
    ].sort(
      (a, b) =>
        toTimestamp(b.occurredAt) - toTimestamp(a.occurredAt) ||
        a.priority - b.priority,
    );

    // Insert after every four events before slicing so page boundaries never reset the cadence.
    const items: DashboardItem[] = [];
    let nextRanking = 0;
    for (const event of events) {
      items.push(event);
      if (rankings.length && (items.length + 1) % RANKING_INTERVAL === 0) {
        items.push(rankings[nextRanking++ % rankings.length]);
      }
    }
    const paged = items.slice(
      pagination.offset,
      pagination.offset + pagination.limit,
    );
    // Repeated slots share the same candidate within this request.
    const visibleRankings = new Set(
      paged.filter((item) => item.type === DashboardItemType.EXERCISE_RANKING),
    );
    await Promise.all(
      Array.from(visibleRankings, async (item) => {
        item.ranking = await this.exercises.ranking(
          currentUserId,
          item.exercise.id,
          RankingMetric.ONE_REP_MAX,
        );
      }),
    );
    return {
      items: paged,
      meta: createPaginationMeta(
        pagination.page,
        pagination.limit,
        items.length,
      ),
    };
  }

  private async getRecentAvatarUpdates(currentUserId: string, cutoff: Date) {
    const result = await this.db.db.execute(sql`
      SELECT u.id, u.username, u.avatar_url, u.avatar_updated_at
      FROM friendships f
      JOIN users u ON u.id = CASE
        WHEN f.sender_id = ${currentUserId} THEN f.receiver_id
        ELSE f.sender_id
      END
      WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      AND f.status = ${FriendshipStatus.ACCEPTED}
      AND u.avatar_url IS NOT NULL
      AND u.avatar_updated_at IS NOT NULL
      AND u.avatar_updated_at >= ${cutoff}
      ORDER BY u.avatar_updated_at DESC, u.id
    `);

    return getRows(result).map(
      (row) =>
        ({
          type: DashboardItemType.FRIEND_AVATAR_UPDATED,
          priority: 1,
          occurredAt: new Date(row.avatar_updated_at),
          friend: {
            id: row.id,
            username: row.username,
            avatarUrl: avatarPath(row.avatar_url),
          },
        }) as DashboardItem,
    );
  }

  private async getDailyRankings(
    currentUserId: string,
    cutoff: Date,
  ): Promise<DashboardItem[]> {
    const result = await this.db.db.execute(sql`
      WITH ranking_users AS (
        SELECT ${currentUserId}::uuid AS user_id
        UNION
        SELECT CASE
          WHEN f.sender_id = ${currentUserId} THEN f.receiver_id
          ELSE f.sender_id
        END
        FROM friendships f
        WHERE f.status = ${FriendshipStatus.ACCEPTED}
        AND (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      )
      SELECT
        e.id,
        e.name_pl,
        e.name_en,
        MAX(w.completed_at) AS occurred_at
      FROM ranking_users ru
      JOIN workout_participants wp ON wp.user_id = ru.user_id
      JOIN workouts w ON w.id = wp.workout_id
        AND w.status = ${WorkoutStatus.COMPLETED}
        AND w.completed_at >= ${cutoff}
      JOIN workout_blocks wb ON wb.workout_id = w.id
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ru.user_id
      JOIN exercises e ON e.id = wbe.exercise_id AND e.is_removed = false
      JOIN workout_exercise_sets wes
        ON wes.workout_block_exercise_id = wbe.id
        AND wes.is_warming = false
        AND wes.reps > 0
        AND wes.weight > 0
      GROUP BY e.id, e.name_pl, e.name_en
      ORDER BY md5(e.id::text || ${currentUserId}::text || (now() AT TIME ZONE 'UTC')::date::text), e.id
    `);

    return getRows(result).map(
      (row): DashboardItem => ({
        type: DashboardItemType.EXERCISE_RANKING,
        priority: 2,
        occurredAt: new Date(row.occurred_at),
        exercise: {
          id: row.id,
          namePl: row.name_pl,
          nameEn: row.name_en,
        },
      }),
    );
  }

  private async getRecentCompletedWorkouts(
    currentUserId: string,
    cutoff: Date,
  ) {
    const result = await this.db.db.execute(sql`
      SELECT
        u.id AS friend_id,
        u.username,
        u.avatar_url,
        w.id,
        CASE WHEN u.show_workout_names_to_friends THEN w.name ELSE 'Trening' END AS workout_name,
        w.completed_at,
        CASE WHEN w.started_at <= w.completed_at
          THEN floor(extract(epoch FROM w.completed_at - w.started_at))::int
        END AS duration_seconds,
        (
          SELECT count(DISTINCT a.exercise_id)::int
          FROM workout_blocks b
          JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = u.id
          JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = a.id
          WHERE b.workout_id = w.id
            AND num_nonnulls(wes.reps, wes.weight, wes.duration_seconds) > 0
        ) AS exercise_count
      FROM friendships f
      JOIN users u ON u.id = CASE
        WHEN f.sender_id = ${currentUserId} THEN f.receiver_id
        ELSE f.sender_id
      END
      JOIN workout_participants wp ON wp.user_id = u.id
      JOIN workouts w ON w.id = wp.workout_id
      WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      AND f.status = ${FriendshipStatus.ACCEPTED}
      AND w.status = ${WorkoutStatus.COMPLETED}
      AND w.completed_at IS NOT NULL
      AND w.completed_at >= ${cutoff}
      ORDER BY w.completed_at DESC, w.id, u.id
    `);

    return getRows(result).map(
      (row) =>
        ({
          type: DashboardItemType.FRIEND_WORKOUT_COMPLETED,
          priority: 3,
          occurredAt: new Date(row.completed_at),
          friend: {
            id: row.friend_id,
            username: row.username,
            avatarUrl: avatarPath(row.avatar_url),
          },
          workout: {
            id: row.id,
            name: row.workout_name,
            completedAt: new Date(row.completed_at),
            exerciseCount: row.exercise_count,
            durationSeconds: row.duration_seconds,
          },
        }) as DashboardItem,
    );
  }

  private async getRecentPersonalBests(currentUserId: string, cutoff: Date) {
    const result = await this.db.db.execute(sql`
      WITH recent_pairs AS (
        SELECT DISTINCT wp.user_id, a.exercise_id
        FROM friendships f
        JOIN workout_participants wp ON wp.user_id = CASE
          WHEN f.sender_id = ${currentUserId} THEN f.receiver_id ELSE f.sender_id END
        JOIN workouts w ON w.id = wp.workout_id
        JOIN workout_blocks b ON b.workout_id = w.id
        JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = wp.user_id
        WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
          AND f.status = ${FriendshipStatus.ACCEPTED}
          AND w.status = ${WorkoutStatus.COMPLETED} AND w.completed_at >= ${cutoff}
      ), scored AS (${scoredSets(sql`
        (wbe.user_id, wbe.exercise_id) IN (SELECT user_id, exercise_id FROM recent_pairs)
        AND NOT wes.is_warming AND wes.reps > 0 AND wes.weight > 0
      `)})
      SELECT s.user_id, u.username, u.avatar_url, s.exercise_id, e.name_pl, e.name_en,
        s.workout_id, s.completed_at, s.id, s.weight, s.reps, s.score / 30 AS estimated,
        CASE WHEN u.show_workout_names_to_friends THEN w.name ELSE 'Trening' END AS workout_name
      FROM scored s
      JOIN users u ON u.id = s.user_id
      JOIN exercises e ON e.id = s.exercise_id AND NOT e.is_removed
      JOIN workouts w ON w.id = s.workout_id
      WHERE s.is_pb AND s.completed_at >= ${cutoff}
      ORDER BY s.completed_at DESC, s.workout_id, s.user_id, s.block_position, s.position
    `);

    return getRows(result).map(
      (row): DashboardItem => ({
        type: DashboardItemType.FRIEND_PERSONAL_BEST,
        priority: 4,
        occurredAt: new Date(row.completed_at),
        friend: {
          id: row.user_id,
          username: row.username,
          avatarUrl: avatarPath(row.avatar_url),
        },
        exercise: {
          id: row.exercise_id,
          namePl: row.name_pl,
          nameEn: row.name_en,
        },
        workout: {
          id: row.workout_id,
          name: row.workout_name,
          completedAt: new Date(row.completed_at),
        },
        set: {
          id: row.id,
          weight: Number(row.weight),
          reps: Number(row.reps),
          estimatedOneRepMax: Number(row.estimated),
        },
      }),
    );
  }

  private async getWeeklySummary(
    currentUserId: string,
  ): Promise<DashboardItem | null> {
    const periodEnd = new Date();
    const periodStart = new Date(periodEnd);
    const daysSinceMonday = (periodStart.getUTCDay() + 6) % 7;
    periodStart.setUTCDate(periodStart.getUTCDate() - daysSinceMonday);
    periodStart.setUTCHours(0, 0, 0, 0);

    const [workoutResult, participantResult, exerciseResult] =
      await Promise.all([
        this.db.db.execute(sql`
        SELECT COUNT(DISTINCT w.id)::int AS workout_count
        FROM workout_participants wp
        JOIN workouts w ON w.id = wp.workout_id
        WHERE wp.user_id = ${currentUserId}
        AND w.status = ${WorkoutStatus.COMPLETED}
        AND w.completed_at IS NOT NULL
        AND w.completed_at >= ${periodStart}
        AND w.completed_at <= ${periodEnd}
      `),
        this.db.db.execute(sql`
        SELECT DISTINCT u.id, u.username, u.avatar_url
        FROM workout_participants current_wp
        JOIN workouts w ON w.id = current_wp.workout_id
        JOIN workout_participants partner_wp ON partner_wp.workout_id = w.id
        JOIN users u ON u.id = partner_wp.user_id
        WHERE current_wp.user_id = ${currentUserId}
        AND partner_wp.user_id <> ${currentUserId}
        AND w.status = ${WorkoutStatus.COMPLETED}
        AND w.completed_at IS NOT NULL
        AND w.completed_at >= ${periodStart}
        AND w.completed_at <= ${periodEnd}
        ORDER BY u.username ASC
      `),
        this.db.db.execute(sql`
        SELECT
          e.id,
          e.name_pl,
          e.name_en,
          COUNT(wes.id)::int AS set_count
        FROM workout_participants wp
        JOIN workouts w ON w.id = wp.workout_id
        JOIN workout_blocks wb ON wb.workout_id = w.id
        JOIN workout_block_exercises wbe
          ON wbe.block_id = wb.id
          AND wbe.user_id = ${currentUserId}
        JOIN exercises e ON e.id = wbe.exercise_id AND e.is_removed = false
        JOIN workout_exercise_sets wes
          ON wes.workout_block_exercise_id = wbe.id
          AND wes.is_warming = false
          AND num_nonnulls(wes.reps, wes.weight, wes.duration_seconds) > 0
        WHERE wp.user_id = ${currentUserId}
        AND w.status = ${WorkoutStatus.COMPLETED}
        AND w.completed_at IS NOT NULL
        AND w.completed_at >= ${periodStart}
        AND w.completed_at <= ${periodEnd}
        GROUP BY e.id, e.name_pl, e.name_en
        ORDER BY set_count DESC, e.name_en ASC
        LIMIT 1
      `),
      ]);

    const workoutCount = Number(getRows(workoutResult)[0]?.workout_count ?? 0);
    if (workoutCount === 0) return null;

    const favorite = getRows(exerciseResult)[0];
    return {
      type: DashboardItemType.WEEKLY_SUMMARY,
      priority: 1.5,
      occurredAt: periodEnd,
      weeklySummary: {
        workoutCount,
        participants: getRows(participantResult).map((row) => ({
          id: row.id,
          username: row.username,
          avatarUrl: avatarPath(row.avatar_url),
        })),
        favoriteExercise: favorite
          ? {
              id: favorite.id,
              namePl: favorite.name_pl,
              nameEn: favorite.name_en,
            }
          : undefined,
        favoriteExerciseSetCount: favorite
          ? Number(favorite.set_count)
          : undefined,
        periodStart,
        periodEnd,
      },
    };
  }
}

function getRows(result: any): any[] {
  return Array.isArray(result) ? result : (result.rows ?? []);
}

function toTimestamp(value: Date | null) {
  return value?.getTime() ?? 0;
}
