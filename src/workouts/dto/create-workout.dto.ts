import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from "class-validator";

export const MAX_WORKOUT_PARTICIPANTS = 10;

export class CreateWorkoutDto {
  @ApiProperty({ example: "Push day" })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name: string;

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
