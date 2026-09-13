import { ApiProperty } from "@nestjs/swagger";

export class ExerciseRankingResponseDto {
  @ApiProperty({ format: "uuid" })
  userId: string;

  @ApiProperty({ example: "mati" })
  username: string;

  @ApiProperty({ example: 112.5 })
  oneRepMax: number;

  @ApiProperty({ example: 100 })
  weight: number;

  @ApiProperty({ example: 5 })
  reps: number;

  @ApiProperty({ format: "uuid" })
  workoutId: string;

  @ApiProperty({ example: "Push day" })
  workoutName: string;

  @ApiProperty({ format: "date-time", nullable: true })
  completedAt: Date | null;
}
