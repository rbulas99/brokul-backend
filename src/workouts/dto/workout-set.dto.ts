import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsInt, IsNumber, IsOptional, Min } from "class-validator";

export class WorkoutSetDto {
  @ApiPropertyOptional({
    description: "Required for strength and bodyweight exercises. Not allowed for cardio.",
    example: 10,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  reps?: number;

  @ApiPropertyOptional({
    description: "Required for strength exercises. Not allowed for bodyweight or cardio.",
    example: 82.5,
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  weight?: number;

  @ApiPropertyOptional({
    description: "Required for cardio exercises. Stored as seconds.",
    example: 120,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  durationSeconds?: number;

  @ApiPropertyOptional({
    description: "Marks this set as a warm-up set.",
    example: false,
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  isWarming?: boolean;
}
