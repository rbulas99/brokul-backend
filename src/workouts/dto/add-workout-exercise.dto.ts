import { ApiProperty } from "@nestjs/swagger";
import { IsInt, IsUUID, Max, Min } from "class-validator";

export const MAX_SETS_PER_EXERCISE = 50;

export class AddWorkoutExerciseDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  exerciseId: string;

  @ApiProperty({
    description: "Number of empty sets created for each participant",
    example: 3,
    minimum: 1,
    maximum: MAX_SETS_PER_EXERCISE,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_SETS_PER_EXERCISE)
  setsCount: number;
}
