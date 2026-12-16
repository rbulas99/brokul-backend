import { WorkoutHistorySummaryDto } from "../../workouts/responses/workout-list-item.response";
import { ApiProperty } from "@nestjs/swagger";

export class ExerciseHistorySetResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: 1 })
  position: number;

  @ApiProperty({ nullable: true, example: 10 })
  reps: number | null;

  @ApiProperty({ nullable: true, example: 82.5 })
  weight: number | null;

  @ApiProperty({ nullable: true, example: 120 })
  durationSeconds: number | null;

  @ApiProperty({ example: false })
  isWarming: boolean;

  @ApiProperty({
    example: false,
    description:
      "Personal best: the set establishes a new estimated 1RM for this exercise.",
  })
  isPb: boolean;
}

export class ExerciseHistoryResponseDto extends WorkoutHistorySummaryDto {
  @ApiProperty({ format: "uuid" })
  workoutId: string;

  @ApiProperty({ example: "Push day" })
  workoutName: string;

  @ApiProperty({ type: ExerciseHistorySetResponseDto, isArray: true })
  sets: ExerciseHistorySetResponseDto[];
}
