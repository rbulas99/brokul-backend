import { ApiProperty } from "@nestjs/swagger";

export class ExerciseRankingResponseDto {
  @ApiProperty({ format: "uuid" })
  userId: string;

  @ApiProperty({ example: "mati" })
  username: string;

  @ApiProperty({ example: "/uploads/avatars/mati.jpg" })
  avatarUrl: string;

  @ApiProperty({ example: 112.5 })
  oneRepMax: number;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 112.5,
    description: "Estimated 1RM in kg or classic Wilks points, depending on the selected metric.",
  })
  points: number | null;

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
