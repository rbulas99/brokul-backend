import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsUUID, Max, Min, ValidateIf } from "class-validator";
import { MAX_SETS_PER_EXERCISE } from "../../workouts/dto/add-workout-exercise.dto";

class TemplateSetCountDto {
  @ApiPropertyOptional({ minimum: 1, maximum: MAX_SETS_PER_EXERCISE, example: 3 })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(MAX_SETS_PER_EXERCISE)
  setsCount?: number;
}

export class WorkoutTemplateExerciseDto extends TemplateSetCountDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  exerciseId: string;
}

export class UpdateTemplateExerciseDto extends TemplateSetCountDto {
  @ApiPropertyOptional({ format: "uuid" })
  @ValidateIf((dto, value) => value !== undefined || dto.setsCount === undefined)
  @IsUUID()
  exerciseId?: string;
}
