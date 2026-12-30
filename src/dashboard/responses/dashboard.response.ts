import { PlanDto } from "../../planned-workouts/planned-workouts.dto";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { BodyPart } from "../../exercises/body-part";
import { ExerciseRankingResponseDto } from "../../exercises/dto/exercise-ranking-response.dto";

export enum DashboardItemType {
  FRIEND_AVATAR_UPDATED = "friendAvatarUpdated",
  EXERCISE_RANKING = "exerciseRanking",
  FRIEND_WORKOUT_ACTIVE = "friendWorkoutActive",
  FRIEND_WORKOUT_COMPLETED = "friendWorkoutCompleted",
  FRIEND_PERSONAL_BEST = "friendPersonalBest",
  RADAR = "radar",
  WORKOUT_INVITATION = "workoutInvitation",
  TEAM_CALENDAR = "teamCalendar",
  WEEKLY_SUMMARY = "weeklySummary",
  MONTHLY_SUMMARY = "monthlySummary",
}

export class DashboardFriendDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "mati" })
  username: string;

  @ApiProperty({ example: "/uploads/avatars/mati.jpg" })
  avatarUrl: string;
}

export class TeamCalendarDayDto {
  @ApiProperty({ format: "date", example: "2026-12-16" })
  date: string;

  @ApiProperty({ example: true })
  hasOwnWorkout: boolean;

  @ApiProperty({ type: DashboardFriendDto, isArray: true })
  participants: DashboardFriendDto[];
}

export class TeamCalendarDto {
  @ApiPropertyOptional({ type: [PlanDto] })
  plans?: PlanDto[];

  @ApiProperty({ format: "date", description: "Current date in Europe/Warsaw" })
  today: string;

  @ApiProperty({ type: TeamCalendarDayDto, isArray: true, description: "Days with completed workouts this month" })
  days: TeamCalendarDayDto[];
}

export class DashboardExerciseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Wyciskanie sztangi" })
  namePl: string;

  @ApiProperty({ example: "Barbell Bench Press" })
  nameEn: string;
}

export class LiveSetDto {
  @ApiProperty() id: string;
  @ApiProperty() position: number;
  @ApiProperty({ type: Number, nullable: true }) reps: number | null;
  @ApiProperty({ type: Number, nullable: true }) weight: number | null;
  @ApiProperty({ type: Number, nullable: true }) durationSeconds: number | null;
  @ApiProperty() isWarming: boolean;
}

export class LiveExerciseDto extends DashboardExerciseDto {
  @ApiProperty({ type: [LiveSetDto] })
  sets: LiveSetDto[];
}

export class LiveParticipantDto extends DashboardFriendDto {
  @ApiPropertyOptional({ type: [LiveExerciseDto], description: "Recorded sets, only included in preview." })
  exercises?: LiveExerciseDto[];
}

export class LiveWorkoutDto {
  @ApiPropertyOptional({ minimum: 0 }) exerciseCount?: number;
  @ApiPropertyOptional({ minimum: 0 }) setCount?: number;
  @ApiProperty({ format: "uuid" }) id: string;
  @ApiProperty() name: string;
  @ApiProperty({ type: String, format: "date-time", nullable: true }) startedAt: Date | null;
  @ApiProperty({ type: [LiveParticipantDto] }) participants: LiveParticipantDto[];
}

export class CompletedParticipantDto extends DashboardFriendDto {
  @ApiProperty({ minimum: 0 })
  setCount: number;

  @ApiProperty({ minimum: 0 })
  exerciseCount: number;
}

export class DashboardWorkoutDto {
  @ApiPropertyOptional({ type: [CompletedParticipantDto] })
  participants?: CompletedParticipantDto[];

  @ApiPropertyOptional({ type: String, format: "date-time", nullable: true })
  startedAt?: Date | null;

  @ApiPropertyOptional({ minimum: 0, description: "Recorded sets across visible friends." })
  setCount?: number;

  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Push day" })
  name: string;

  @ApiProperty({ format: "date-time", nullable: true })
  completedAt: Date | null;

  @ApiPropertyOptional({
    example: 6,
    description:
      "Distinct exercises with recorded sets across visible friends on friendWorkoutCompleted.",
  })
  exerciseCount?: number;

  @ApiPropertyOptional({
    type: Number,
    example: 3600,
    nullable: true,
    description:
      "Elapsed seconds on friendWorkoutCompleted, or null if the start time is missing or invalid.",
  })
  durationSeconds?: number | null;
}

export class DashboardSetDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: 82.5 })
  weight: number;

  @ApiProperty({ example: 5 })
  reps: number;

  @ApiProperty({ example: 96.25 })
  estimatedOneRepMax: number;
}

export class DashboardPeriodSummaryDto {
  @ApiProperty({ example: 3 })
  workoutCount: number;

  @ApiProperty({ example: 36, description: "Recorded working sets" })
  setCount: number;

  @ApiProperty({ example: 12, description: "Distinct exercises per workout, summed across the period" })
  exerciseCount: number;

  @ApiProperty({ example: 155, description: "Full minutes across completed workouts" })
  durationMinutes: number;

  @ApiPropertyOptional({ type: () => DashboardExerciseDto })
  favoriteExercise?: DashboardExerciseDto;

  @ApiPropertyOptional({ example: 8 })
  favoriteExerciseSetCount?: number;

  @ApiProperty({ format: "date-time" })
  periodStart: Date;

  @ApiProperty({ format: "date-time" })
  periodEnd: Date;
}

export class DashboardItemResponseDto {
  @ApiProperty({ enum: DashboardItemType })
  type: DashboardItemType;

  @ApiProperty({ format: "date-time", nullable: true })
  occurredAt: Date | null;

  @ApiPropertyOptional({ type: DashboardFriendDto })
  friend?: DashboardFriendDto;

  @ApiPropertyOptional({ type: DashboardExerciseDto })
  exercise?: DashboardExerciseDto;

  @ApiPropertyOptional({ type: LiveWorkoutDto })
  liveWorkout?: LiveWorkoutDto;

  @ApiPropertyOptional({ type: DashboardWorkoutDto })
  workout?: DashboardWorkoutDto;

  @ApiPropertyOptional({ type: DashboardSetDto })
  set?: DashboardSetDto;

  @ApiPropertyOptional({ type: ExerciseRankingResponseDto, isArray: true })
  ranking?: ExerciseRankingResponseDto[];

  @ApiPropertyOptional({ description: "Global ranking slot in the feed" })
  rankingPosition?: number;

  @ApiPropertyOptional({ type: PlanDto })
  invitation?: PlanDto;

  @ApiPropertyOptional({ type: TeamCalendarDto })
  teamCalendar?: TeamCalendarDto;

  @ApiPropertyOptional({ type: () => DashboardPeriodSummaryDto })
  weeklySummary?: DashboardPeriodSummaryDto;

  @ApiPropertyOptional({ type: () => DashboardPeriodSummaryDto, description: "Previous full calendar month, only on the first day in Europe/Warsaw." })
  monthlySummary?: DashboardPeriodSummaryDto;

  @ApiPropertyOptional({ type: () => DashboardRadarResponseDto, isArray: true })
  radar?: DashboardRadarResponseDto[];
}

export class BodyPartSetsDto {
  @ApiProperty({ enum: BodyPart, example: BodyPart.CHEST })
  bodyPart: BodyPart;

  @ApiProperty({ minimum: 0, example: 12 })
  setsCount: number;
}

export class DashboardRadarResponseDto {
  @ApiProperty({ enum: [7, 30, 90] })
  days: number;

  @ApiProperty({ format: "date-time" })
  periodStart: Date;

  @ApiProperty({ format: "date-time" })
  periodEnd: Date;

  @ApiProperty({ type: BodyPartSetsDto, isArray: true })
  setsByBodyPart: BodyPartSetsDto[];
}
