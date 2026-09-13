import { Type } from "class-transformer";
import {
  IsArray,
  IsOptional,
  IsString,
  Length,
  ValidateNested,
} from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { WorkoutTemplateExerciseDto } from "./workout-template-exercise.dto";

export class CreateWorkoutTemplateDto {
  @ApiProperty({ example: "Push day" })
  @IsString()
  @Length(1, 120)
  name: string;

  @ApiPropertyOptional({ example: "Chest, shoulders and triceps" })
  @IsOptional()
  @IsString()
  @Length(0, 1000)
  description?: string;

  @ApiPropertyOptional({ type: WorkoutTemplateExerciseDto, isArray: true })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkoutTemplateExerciseDto)
  exercises?: WorkoutTemplateExerciseDto[];
}
