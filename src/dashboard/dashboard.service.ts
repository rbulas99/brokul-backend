import { PlannedWorkoutsService } from "../planned-workouts/planned-workouts.service";
import { PlanDto } from "../planned-workouts/planned-workouts.dto";
import { maskWorkoutName } from "../workouts/workout-name";
import { Injectable } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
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
import { BODY_PARTS } from "../exercises/body-part";
import { CompletedParticipantDto, LiveWorkoutDto, DashboardPeriodSummaryDto, DashboardItemType, DashboardRadarResponseDto, TeamCalendarDto, TeamCalendarDayDto } from "./responses/dashboard.response";

const RECENCY_DAYS = 30;
const RANKING_INTERVAL = 5;
const PERSONAL_BEST_INTERVAL = 5;

// Both feed queries alias the visible friend as u and their workout as w.
const recordedStats = sql`(
  SELECT json_build_object(
    'ids', coalesce(array_agg(DISTINCT a.exercise_id), '{}'),
    'sets', count(*)::int
  )
  FROM workout_blocks b
  JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = u.id
  JOIN workout_exercise_sets s ON s.workout_block_exercise_id = a.id
  WHERE b.workout_id = w.id AND NOT s.is_prefilled
    AND num_nonnulls(s.reps, s.weight, s.duration_seconds) > 0
)`;

function addStats(
  workout: { id: string; exerciseCount?: number; setCount?: number },
  seen: Map<string, Set<string>>,
  stats: { ids: string[]; sets: number },
) {
  const ids = seen.get(workout.id) ?? new Set<string>();
  for (const id of stats.ids) ids.add(id);
  seen.set(workout.id, ids);
  workout.exerciseCount = ids.size;
  workout.setCount = (workout.setCount ?? 0) + stats.sets;
}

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
  liveWorkout?: LiveWorkoutDto;
  workout?: {
    id: string;
    name: string;
    startedAt?: Date | null;
    completedAt: Date | null;
    participants?: CompletedParticipantDto[];
    exerciseCount?: number;
    setCount?: number;
    durationSeconds?: number | null;
  };
  set?: {
    id: string;
    weight: number;
    reps: number;
    estimatedOneRepMax: number;
  };
  ranking?: ExerciseRankingResponseDto[];
  radar?: DashboardRadarResponseDto[];
  invitation?: PlanDto;
  teamCalendar?: TeamCalendarDto;
  rankingPosition?: number;
  weeklySummary?: DashboardPeriodSummaryDto;
  monthlySummary?: DashboardPeriodSummaryDto;
};

@Injectable()
export class DashboardService {
  constructor(
    private readonly db: DatabaseService,
    private readonly exercises: ExercisesService,
    private readonly plans: PlannedWorkoutsService,
  ) {}

  private async getRadar(currentUserId: string, periodEnd: Date): Promise<DashboardRadarResponseDto[]> {
    const start = (days: number) => new Date(periodEnd.getTime() - days * 86_400_000);
    const result = await this.db.db.execute(sql`
      SELECT e.body_part,
        COUNT(*) FILTER (WHERE w.completed_at >= ${start(7)})::int AS week,
        COUNT(*) FILTER (WHERE w.completed_at >= ${start(30)})::int AS month,
        COUNT(*)::int AS quarter
      FROM workout_participants p
      JOIN workouts w ON w.id = p.workout_id
      JOIN workout_blocks b ON b.workout_id = w.id
      JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = p.user_id
      JOIN exercises e ON e.id = a.exercise_id
      JOIN workout_exercise_sets s ON s.workout_block_exercise_id = a.id
      WHERE p.user_id = ${currentUserId}
        AND w.status = ${WorkoutStatus.COMPLETED}
        AND w.completed_at BETWEEN ${start(90)} AND ${periodEnd}
        AND NOT s.is_warming AND NOT s.is_prefilled
        AND num_nonnulls(s.reps, s.weight, s.duration_seconds) > 0
      GROUP BY e.body_part
    `);
    const counts = new Map(getRows(result).map(row => [row.body_part, row]));
    return ([7, 30, 90] as const).map(days => ({
      days,
      periodStart: start(days),
      periodEnd,
      setsByBodyPart: BODY_PARTS.map(bodyPart => ({
        bodyPart,
        setsCount: counts.get(bodyPart)?.[days === 7 ? "week" : days === 30 ? "month" : "quarter"] ?? 0,
      })),
    }));
  }

  private async getTeamCalendar(currentUserId: string, now: Date): Promise<TeamCalendarDto> {
    const result = await this.db.db.execute(sql`
      WITH calendar AS (
        SELECT ${now}::timestamptz AT TIME ZONE 'Europe/Warsaw' AS local_now
      ), crew AS (
        SELECT ${currentUserId}::uuid AS user_id
        UNION
        SELECT CASE WHEN f.sender_id = ${currentUserId} THEN f.receiver_id ELSE f.sender_id END
        FROM friendships f
        WHERE f.status = ${FriendshipStatus.ACCEPTED}
          AND (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      ), attendance AS (
        SELECT DISTINCT p.user_id,
          to_char(w.completed_at AT TIME ZONE 'Europe/Warsaw', 'YYYY-MM-DD') AS day
        FROM crew c
        JOIN workout_participants p ON p.user_id = c.user_id
        JOIN workouts w ON w.id = p.workout_id
        CROSS JOIN calendar
        WHERE w.status = ${WorkoutStatus.COMPLETED}
          AND w.completed_at >= (date_trunc('month', local_now) AT TIME ZONE 'Europe/Warsaw')
          AND w.completed_at <= ${now}
      )
      SELECT to_char(local_now, 'YYYY-MM-DD') AS today, a.day, u.id, u.username, u.avatar_url,
        u.id = ${currentUserId} AS is_self
      FROM calendar
      LEFT JOIN attendance a ON true
      LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.day, is_self DESC, u.username, u.id
    `);
    const rows = getRows(result);
    const days = new Map<string, TeamCalendarDayDto>();
    for (const row of rows) {
      if (!row.day) continue;
      let day = days.get(row.day);
      if (!day) {
        day = { date: row.day, hasOwnWorkout: false, participants: [] };
        days.set(row.day, day);
      }
      if (row.is_self) day.hasOwnWorkout = true;
      day.participants.push({ id: row.id, username: row.username, avatarUrl: avatarPath(row.avatar_url) });
    }
    return { today: rows[0].today, days: Array.from(days.values()) };
  }

  async preview(currentUserId: string, workoutId: string): Promise<LiveWorkoutDto> {
    const [workout] = await this.activeWorkouts(currentUserId, workoutId);
    if (!workout) throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    return workout;
  }

  private async activeWorkouts(currentUserId: string, workoutId?: string): Promise<LiveWorkoutDto[]> {
    // Scope the preview to the same friend and active session in a single database snapshot.
    const exercises = workoutId ? sql`(
      SELECT coalesce(json_agg(json_build_object(
        'id', a.id, 'namePl', e.name_pl, 'nameEn', e.name_en,
        'sets', (
          SELECT coalesce(json_agg(json_build_object(
            'id', s.id, 'position', s.position, 'reps', s.reps, 'weight', s.weight,
            'durationSeconds', s.duration_seconds, 'isWarming', s.is_warming
          ) ORDER BY s.position, s.id), '[]')
          FROM workout_exercise_sets s
          WHERE s.workout_block_exercise_id = a.id AND NOT s.is_prefilled
            AND num_nonnulls(s.reps, s.weight, s.duration_seconds) > 0
        )
      ) ORDER BY b.position, a.id), '[]')
      FROM workout_blocks b
      JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = u.id
      JOIN exercises e ON e.id = a.exercise_id
      WHERE b.workout_id = w.id
    )` : sql`NULL`;
    const result = await this.db.db.execute(sql`
      SELECT w.id, w.name, w.started_at, u.id AS user_id, u.username, u.avatar_url,
        owner.show_workout_names_to_friends AND u.show_workout_names_to_friends AS show_name,
        ${recordedStats} AS stats,
        ${exercises} AS exercises
      FROM workouts w
      JOIN users owner ON owner.id = w.created_by
      JOIN workout_participants p ON p.workout_id = w.id
      JOIN users u ON u.id = p.user_id
      WHERE w.status = ${WorkoutStatus.ACTIVE}
        ${workoutId ? sql`AND w.id = ${workoutId}` : sql``}
        AND EXISTS (
          SELECT 1 FROM friendships f WHERE f.status = ${FriendshipStatus.ACCEPTED}
            AND ((f.sender_id = ${currentUserId} AND f.receiver_id = u.id)
              OR (f.receiver_id = ${currentUserId} AND f.sender_id = u.id))
        )
      ORDER BY w.started_at DESC NULLS LAST, w.id, u.username, u.id
    `);
    const seen = new Map<string, Set<string>>();
    const workouts = new Map<string, LiveWorkoutDto>();
    for (const row of getRows(result)) {
      let workout = workouts.get(row.id);
      if (!workout) {
        workout = { id: row.id, name: row.name, startedAt: row.started_at, participants: [] };
        workouts.set(row.id, workout);
      }
      if (!row.show_name) workout.name = maskWorkoutName(row.name);
      addStats(workout, seen, row.stats);
      workout.participants.push({
        id: row.user_id, username: row.username, avatarUrl: avatarPath(row.avatar_url),
        ...(workoutId ? { exercises: row.exercises } : {}),
      });
    }
    return Array.from(workouts.values());
  }

  async list(
    currentUserId: string,
    query: ListDashboardDto,
  ): Promise<{ items: DashboardItem[]; meta: PaginationMeta }> {
    const pagination = normalizePagination(query);
    const now = new Date(Date.now());
    const cutoff = new Date(now.getTime() - RECENCY_DAYS * 86_400_000);

    const [active, avatars, rankings, workouts, personalBests, summaries, plans] =
      await Promise.all([
        this.activeWorkouts(currentUserId),
        this.getRecentAvatarUpdates(currentUserId, cutoff),
        this.getDailyRankings(currentUserId, cutoff),
        this.getRecentCompletedWorkouts(currentUserId, cutoff),
        this.getRecentPersonalBests(currentUserId, cutoff),
        this.getPeriodSummaries(currentUserId, cutoff, now),
        this.plans.upcoming(currentUserId),
      ]);

    const month = summaries.find(item => item.monthlySummary);
    const [currentWeek, ...pastWeeks] = summaries.filter(item => item.weeklySummary);
    const events = [
      ...avatars,
      ...pastWeeks,
      ...workouts,
      ...personalBests,
    ].sort(
      (a, b) =>
        toTimestamp(b.occurredAt) - toTimestamp(a.occurredAt) ||
        a.priority - b.priority,
    );

    // Reserve global slots before pagination so special cards never restart on page two.
    const items: DashboardItem[] = [];
    // Pick the newest unanswered invitation before sorting by training time.
    const pending = plans.find(plan => plan.status === "PENDING");
    const scheduled = plans.sort((a, b) => a.date.localeCompare(b.date) || a.from.localeCompare(b.from));
    const invitation = scheduled.find(plan => plan.isToday && plan.status === "ACCEPTED") ?? pending ?? scheduled[0];
    if (invitation) items.push({ type: DashboardItemType.WORKOUT_INVITATION, invitation, occurredAt: null, priority: 0 });
    if (currentWeek) items.push(currentWeek);
    if (month) items.push(month);
    items.push({ type: DashboardItemType.TEAM_CALENDAR, occurredAt: null, priority: 0 });
    const lastBest = new Map<string, number>();
    let nextRanking = 0;
    const insertRankingIfDue = () => {
      if (rankings.length && (items.length + 1) % RANKING_INTERVAL === 0) {
        items.push(rankings[nextRanking++ % rankings.length]);
      }
    };
    insertRankingIfDue();
    items.push({ type: DashboardItemType.RADAR, occurredAt: null, priority: 0 });
    insertRankingIfDue();
    const liveCards: DashboardItem[] = active.map(liveWorkout => ({
      type: DashboardItemType.FRIEND_WORKOUT_ACTIVE,
      liveWorkout,
      occurredAt: liveWorkout.startedAt,
      priority: 0,
    }));
    for (const event of [...liveCards, ...events]) {
      if (event.type === DashboardItemType.FRIEND_PERSONAL_BEST) {
        const previous = lastBest.get(event.friend.id);
        if (previous !== undefined && items.length - previous < PERSONAL_BEST_INTERVAL) continue;
        lastBest.set(event.friend.id, items.length);
      }
      items.push(event);
      insertRankingIfDue();
    }
    const paged = items.slice(
      pagination.offset,
      pagination.offset + pagination.limit,
    );
    const radar = paged.find(item => item.type === DashboardItemType.RADAR);
    const calendar = paged.find(item => item.type === DashboardItemType.TEAM_CALENDAR);
    // Repeated slots share the same candidate within this request.
    const visibleRankings = new Set(
      paged.filter((item) => item.type === DashboardItemType.EXERCISE_RANKING),
    );
    const [radarData, calendarData] = await Promise.all([
      radar ? this.getRadar(currentUserId, now) : undefined,
      calendar ? this.getTeamCalendar(currentUserId, now) : undefined,
      ...Array.from(visibleRankings, async (item) => {
        item.ranking = await this.exercises.ranking(
          currentUserId,
          item.exercise.id,
          RankingMetric.ONE_REP_MAX,
        );
      }),
    ]);
    if (radar) radar.radar = radarData;
    if (calendar) {
      calendar.teamCalendar = calendarData;
      if (scheduled.length) calendar.teamCalendar.plans = scheduled;
    }
    return {
      // The client de-duplicates by key. Recurring rankings must retain their own slots.
      items: paged.map((item, index) => item.type === DashboardItemType.EXERCISE_RANKING
        ? { ...item, rankingPosition: pagination.offset + index + 1 }
        : item),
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
        w.name AS workout_name, owner.show_workout_names_to_friends AND u.show_workout_names_to_friends AS show_name,
        w.completed_at,
        CASE WHEN w.started_at <= w.completed_at
          THEN floor(extract(epoch FROM w.completed_at - w.started_at))::int
        END AS duration_seconds,
        w.started_at,
        ${recordedStats} AS stats
      FROM friendships f
      JOIN users u ON u.id = CASE
        WHEN f.sender_id = ${currentUserId} THEN f.receiver_id
        ELSE f.sender_id
      END
      JOIN workout_participants wp ON wp.user_id = u.id
      JOIN workouts w ON w.id = wp.workout_id
      JOIN users owner ON owner.id = w.created_by
      WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      AND f.status = ${FriendshipStatus.ACCEPTED}
      AND w.status = ${WorkoutStatus.COMPLETED}
      AND w.completed_at IS NOT NULL
      AND w.completed_at >= ${cutoff}
      ORDER BY w.completed_at DESC, w.id, u.username, u.id
    `);

    const seen = new Map<string, Set<string>>();
    const cards = new Map<string, DashboardItem>();
    for (const row of getRows(result)) {
      const friend = { id: row.friend_id, username: row.username, avatarUrl: avatarPath(row.avatar_url) };
      let card = cards.get(row.id);
      if (!card) {
        const completedAt = new Date(row.completed_at);
        card = {
          type: DashboardItemType.FRIEND_WORKOUT_COMPLETED,
          priority: 3,
          occurredAt: completedAt,
          friend,
          workout: {
            id: row.id,
            name: row.workout_name,
            startedAt: row.started_at,
            completedAt,
            durationSeconds: row.duration_seconds,
            participants: [],
          },
        };
        cards.set(row.id, card);
      }
      const workout = card.workout;
      if (!row.show_name) workout.name = maskWorkoutName(row.workout_name);
      workout.participants.push({ ...friend, exerciseCount: row.stats.ids.length, setCount: row.stats.sets });
      addStats(workout, seen, row.stats);
    }
    return Array.from(cards.values());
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
        w.name AS workout_name, u.show_workout_names_to_friends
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
          name: row.show_workout_names_to_friends ? row.workout_name : maskWorkoutName(row.workout_name),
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

  private async getPeriodSummaries(
    currentUserId: string,
    cutoff: Date,
    now: Date,
  ): Promise<DashboardItem[]> {
    // Convert each local midnight separately to handle daylight saving transitions.
    // A month may start on Monday, so its start alone cannot identify the period.
    const result = await this.db.db.execute(sql`
      WITH local_time AS (
        SELECT ${now}::timestamptz AT TIME ZONE 'Europe/Warsaw' AS today
      ), bounds AS (
        SELECT false AS monthly, monday AT TIME ZONE 'Europe/Warsaw' AS starts_at,
          (monday + interval '7 days') AT TIME ZONE 'Europe/Warsaw' AS ends_at
        FROM generate_series(
          date_trunc('week', ${cutoff}::timestamptz AT TIME ZONE 'Europe/Warsaw'),
          date_trunc('week', ${now}::timestamptz AT TIME ZONE 'Europe/Warsaw'),
          interval '7 days'
        ) AS monday
        UNION ALL
        SELECT true,
          (date_trunc('month', today) - interval '1 month') AT TIME ZONE 'Europe/Warsaw',
          date_trunc('month', today) AT TIME ZONE 'Europe/Warsaw'
        FROM local_time WHERE extract(day FROM today) = 1
      ), periods AS (
        SELECT row_number() OVER () AS period_id, * FROM bounds
      ), sessions AS (
        SELECT p.period_id, w.id,
          CASE WHEN w.started_at <= w.completed_at
            THEN EXTRACT(EPOCH FROM w.completed_at - w.started_at) ELSE 0 END AS seconds
        FROM periods p
        JOIN workouts w ON w.completed_at >= p.starts_at AND w.completed_at < p.ends_at
        JOIN workout_participants wp ON wp.workout_id = w.id AND wp.user_id = ${currentUserId}
        WHERE w.status = ${WorkoutStatus.COMPLETED} AND w.completed_at <= ${now}
      ), durations AS (
        SELECT period_id, COUNT(*)::int AS workout_count, FLOOR(SUM(seconds) / 60)::int AS minutes
        FROM sessions GROUP BY period_id
      ), exercise_counts AS (
        SELECT s.period_id, e.id, e.name_pl, e.name_en, COUNT(*)::int AS set_count,
          COUNT(DISTINCT s.id) AS workout_count
        FROM sessions s
        JOIN workout_blocks b ON b.workout_id = s.id
        JOIN workout_block_exercises a ON a.block_id = b.id AND a.user_id = ${currentUserId}
        JOIN exercises e ON e.id = a.exercise_id AND NOT e.is_removed
        JOIN workout_exercise_sets t ON t.workout_block_exercise_id = a.id
        WHERE NOT t.is_warming AND NOT t.is_prefilled
          AND num_nonnulls(t.reps, t.weight, t.duration_seconds) > 0
        GROUP BY s.period_id, e.id
      ), exercise_stats AS (
        SELECT DISTINCT ON (period_id) period_id, id, name_pl, name_en, set_count,
          (SUM(set_count) OVER (PARTITION BY period_id))::int AS total_sets,
          (SUM(workout_count) OVER (PARTITION BY period_id))::int AS total_exercises
        FROM exercise_counts
        ORDER BY period_id, set_count DESC, name_en, id
      )
      SELECT w.monthly, w.starts_at, LEAST(w.ends_at - interval '1 millisecond', ${now}::timestamptz) AS period_end,
        COALESCE(d.workout_count, 0) AS workout_count, COALESCE(d.minutes, 0) AS minutes,
        COALESCE(f.total_sets, 0) AS total_sets, COALESCE(f.total_exercises, 0) AS total_exercises,
        f.id, f.name_pl, f.name_en, f.set_count
      FROM periods w
      LEFT JOIN durations d ON d.period_id = w.period_id
      LEFT JOIN exercise_stats f ON f.period_id = w.period_id
      ORDER BY w.starts_at DESC
    `);
    return getRows(result).map((row): DashboardItem => {
      const summary: DashboardPeriodSummaryDto = {
        workoutCount: row.workout_count,
        setCount: row.total_sets,
        exerciseCount: row.total_exercises,
        durationMinutes: row.minutes,
        favoriteExercise: row.id ? { id: row.id, namePl: row.name_pl, nameEn: row.name_en } : undefined,
        favoriteExerciseSetCount: row.set_count ?? undefined,
        periodStart: new Date(row.starts_at),
        periodEnd: new Date(row.period_end),
      };
      const base = { priority: 1.5, occurredAt: summary.periodEnd };
      return row.monthly
        ? { ...base, type: DashboardItemType.MONTHLY_SUMMARY, monthlySummary: summary }
        : { ...base, type: DashboardItemType.WEEKLY_SUMMARY, weeklySummary: summary };
    });
  }
}

function getRows(result: any): any[] {
  return Array.isArray(result) ? result : (result.rows ?? []);
}

function toTimestamp(value: Date | null) {
  return value?.getTime() ?? 0;
}
