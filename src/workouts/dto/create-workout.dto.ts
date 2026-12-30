import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from "class-validator";

export const MAX_WORKOUT_PARTICIPANTS = 10;

export class CreateWorkoutDto {
  @ApiPropertyOptional({ example: "Push day", description: "Required unless repeating or starting a planned workout." })
  @ValidateIf((dto, value) => (!dto.repeatWorkoutId && !dto.plannedWorkoutId) || value !== undefined)
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ format: "uuid", description: "Start today's accepted plan with its confirmed participants." })
  @IsOptional()
  @IsUUID()
  plannedWorkoutId?: string;

  @ApiPropertyOptional({ format: "uuid", description: "Completed workout to repeat instead of a template." })
  @IsOptional()
  @IsUUID()
  repeatWorkoutId?: string;

  @ApiPropertyOptional({ format: "uuid", description: "Source participant, defaulting to yourself if present, otherwise the creator." })
  @IsOptional()
  @IsUUID()
  repeatParticipantId?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    maxItems: MAX_WORKOUT_PARTICIPANTS - 1,
    example: [
      "22222222-2222-4222-8222-222222222222",
      "33333333-3333-4333-8333-333333333333",
    ],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MAX_WORKOUT_PARTICIPANTS - 1)
  @IsUUID("4", { each: true })
  participants?: string[];

  @ApiPropertyOptional({
    description: "Start workout with blocks copied from this workout template.",
    format: "uuid",
    nullable: true,
  })
  @Transform(({ value }) => (value === null || value === "" ? undefined : value))
  @IsOptional()
  @IsUUID()
  templateId?: string | null;
}
