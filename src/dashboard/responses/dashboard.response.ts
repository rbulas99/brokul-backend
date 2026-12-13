import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ExerciseRankingResponseDto } from "../../exercises/dto/exercise-ranking-response.dto";

export enum DashboardItemType {
  FRIEND_AVATAR_UPDATED = "friendAvatarUpdated",
  EXERCISE_RANKING = "exerciseRanking",
  FRIEND_WORKOUT_COMPLETED = "friendWorkoutCompleted",
  FRIEND_PERSONAL_BEST = "friendPersonalBest",
  WEEKLY_SUMMARY = "weeklySummary",
}

export class DashboardFriendDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "mati" })
  username: string;

  @ApiPropertyOptional({ nullable: true, example: "/uploads/avatars/mati.jpg" })
  avatarUrl: string | null;
}

export class DashboardExerciseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Wyciskanie sztangi" })
  namePl: string;

  @ApiProperty({ example: "Barbell Bench Press" })
  nameEn: string;
}

export class DashboardWorkoutDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Push day" })
  name: string;

  @ApiProperty({ format: "date-time", nullable: true })
  completedAt: Date | null;

  @ApiPropertyOptional({
    example: 6,
    description:
      "Distinct exercises with recorded sets for this friend on friendWorkoutCompleted.",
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

export class DashboardWeeklySummaryDto {
  @ApiProperty({ example: 3 })
  workoutCount: number;

  @ApiProperty({ type: () => DashboardFriendDto, isArray: true })
  participants: DashboardFriendDto[];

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

  @ApiPropertyOptional({ type: DashboardWorkoutDto })
  workout?: DashboardWorkoutDto;

  @ApiPropertyOptional({ type: DashboardSetDto })
  set?: DashboardSetDto;

  @ApiPropertyOptional({ type: ExerciseRankingResponseDto, isArray: true })
  ranking?: ExerciseRankingResponseDto[];

  @ApiPropertyOptional({ type: () => DashboardWeeklySummaryDto })
  weeklySummary?: DashboardWeeklySummaryDto;
}
