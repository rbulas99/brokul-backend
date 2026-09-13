import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsEnum, IsInt, IsOptional, Max, Min } from "class-validator";
import { WorkoutStatus } from "../workout-status";

export class ListWorkoutsDto {
  @ApiPropertyOptional({
    enum: [WorkoutStatus.ACTIVE, WorkoutStatus.COMPLETED],
    example: WorkoutStatus.ACTIVE,
  })
  @IsOptional()
  @IsEnum(WorkoutStatus)
  status?: WorkoutStatus.ACTIVE | WorkoutStatus.COMPLETED;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
