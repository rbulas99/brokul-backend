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
}

export class ExerciseHistoryResponseDto {
  @ApiProperty({ format: "uuid" })
  workoutId: string;

  @ApiProperty({ example: "Push day" })
  workoutName: string;

  @ApiProperty({ format: "date-time", nullable: true })
  completedAt: Date | null;

  @ApiProperty({ type: ExerciseHistorySetResponseDto, isArray: true })
  sets: ExerciseHistorySetResponseDto[];
}
