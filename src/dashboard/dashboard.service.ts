import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import { FriendshipStatus } from "../friends/friendship-status";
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

type DashboardItem = {
  type: DashboardItemType;
  occurredAt: Date | null;
  priority: number;
  friend?: {
    id: string;
    username: string;
    avatarUrl: string | null;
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
  };
  set?: {
    id: string;
    weight: number;
    reps: number;
    estimatedOneRepMax: number;
  };
  ranking?: any[];
  weeklySummary?: {
    workoutCount: number;
    participants: Array<{
      id: string;
      username: string;
      avatarUrl: string | null;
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

    const [avatars, rankingItem, workouts, personalBests, weeklySummary] =
      await Promise.all([
        this.getRecentAvatarUpdates(currentUserId, cutoff),
        this.getRandomRanking(currentUserId, cutoff),
        this.getRecentCompletedWorkouts(currentUserId, cutoff),
        this.getRecentPersonalBests(currentUserId, cutoff),
        this.getWeeklySummary(currentUserId),
      ]);

    const items = [
      ...avatars,
      ...(pagination.page === 1 && weeklySummary ? [weeklySummary] : []),
      ...(rankingItem ? [rankingItem] : []),
      ...workouts,
      ...personalBests,
    ].sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return toTimestamp(b.occurredAt) - toTimestamp(a.occurredAt);
    });

    const paged = items.slice(
      pagination.offset,
      pagination.offset + pagination.limit,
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
      ORDER BY u.avatar_updated_at DESC
    `);

    return getRows(result).map(
      (row) =>
        ({
          type: DashboardItemType.FRIEND_AVATAR_UPDATED,
          priority: 1,
          occurredAt: row.avatar_updated_at,
          friend: {
            id: row.id,
            username: row.username,
            avatarUrl: row.avatar_url,
          },
        }) as DashboardItem,
    );
  }

  private async getRandomRanking(
    currentUserId: string,
    cutoff: Date,
  ): Promise<DashboardItem | null> {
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
        AND wes.reps IS NOT NULL
        AND wes.weight IS NOT NULL
      GROUP BY e.id, e.name_pl, e.name_en
      ORDER BY random()
      LIMIT 1
    `);

    const row = getRows(result)[0];
    if (!row) return null;

    const ranking = await this.exercises.ranking(
      currentUserId,
      row.id,
      RankingMetric.ONE_REP_MAX,
    );
    if (!ranking.length) return null;

    return {
      type: DashboardItemType.EXERCISE_RANKING,
      priority: 2,
      occurredAt: row.occurred_at,
      exercise: {
        id: row.id,
        namePl: row.name_pl,
        nameEn: row.name_en,
      },
      ranking,
    };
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
        u.show_workout_names_to_friends,
        w.id,
        w.name,
        w.completed_at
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
      ORDER BY w.completed_at DESC
    `);

    return getRows(result).map(
      (row) =>
        ({
          type: DashboardItemType.FRIEND_WORKOUT_COMPLETED,
          priority: 3,
          occurredAt: row.completed_at,
          friend: {
            id: row.friend_id,
            username: row.username,
            avatarUrl: row.avatar_url,
          },
          workout: {
            id: row.id,
            name: row.show_workout_names_to_friends
              ? row.workout_name
              : "Trening",
            completedAt: row.completed_at,
          },
        }) as DashboardItem,
    );
  }

  private async getRecentPersonalBests(currentUserId: string, cutoff: Date) {
    const result = await this.db.db.execute(sql`
      SELECT
        u.id AS friend_id,
        u.username,
        u.avatar_url,
        u.show_workout_names_to_friends,
        e.id AS exercise_id,
        e.name_pl,
        e.name_en,
        w.id AS workout_id,
        w.name AS workout_name,
        w.completed_at,
        w.started_at,
        w.created_at,
        wes.id AS set_id,
        wes.reps,
        wes.weight,
        wb.position AS block_position,
        wes.position AS set_position
      FROM friendships f
      JOIN users u ON u.id = CASE
        WHEN f.sender_id = ${currentUserId} THEN f.receiver_id
        ELSE f.sender_id
      END
      JOIN workout_participants wp ON wp.user_id = u.id
      JOIN workouts w ON w.id = wp.workout_id
        AND w.status = ${WorkoutStatus.COMPLETED}
      JOIN workout_blocks wb ON wb.workout_id = w.id
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = u.id
      JOIN exercises e ON e.id = wbe.exercise_id AND e.is_removed = false
      JOIN workout_exercise_sets wes
        ON wes.workout_block_exercise_id = wbe.id
        AND wes.is_warming = false
        AND wes.reps IS NOT NULL
        AND wes.weight IS NOT NULL
      WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      AND f.status = ${FriendshipStatus.ACCEPTED}
      ORDER BY u.id, e.id,
        w.completed_at ASC NULLS LAST,
        w.started_at ASC NULLS LAST,
        w.created_at ASC,
        wb.position ASC,
        wes.position ASC
    `);

    const bestByFriendExercise = new Map<string, number>();
    const items: DashboardItem[] = [];

    for (const row of getRows(result)) {
      const reps = Number(row.reps);
      const weight = Number(row.weight);
      const estimated = weight * (1 + reps / 30);
      if (!Number.isFinite(estimated) || reps <= 0 || weight <= 0) continue;

      const key = `${row.friend_id}:${row.exercise_id}`;
      const best = bestByFriendExercise.get(key) ?? 0;
      const isPb = estimated > best;
      if (isPb) bestByFriendExercise.set(key, estimated);

      const completedAt = row.completed_at ? new Date(row.completed_at) : null;
      if (!isPb || !completedAt || completedAt < cutoff) continue;

      items.push({
        type: DashboardItemType.FRIEND_PERSONAL_BEST,
        priority: 4,
        occurredAt: completedAt,
        friend: {
          id: row.friend_id,
          username: row.username,
          avatarUrl: row.avatar_url,
        },
        exercise: {
          id: row.exercise_id,
          namePl: row.name_pl,
          nameEn: row.name_en,
        },
        workout: {
          id: row.workout_id,
          name: row.workout_name,
          completedAt,
        },
        set: {
          id: row.set_id,
          weight,
          reps,
          estimatedOneRepMax: estimated,
        },
      });
    }

    return items.sort(
      (a, b) => toTimestamp(b.occurredAt) - toTimestamp(a.occurredAt),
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
          avatarUrl: row.avatar_url,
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
  return value ? new Date(value).getTime() : 0;
}
