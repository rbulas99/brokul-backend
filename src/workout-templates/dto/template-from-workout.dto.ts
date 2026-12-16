import { ApiProperty } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import { IsString, IsUUID, Length } from "class-validator";

export class TemplateFromWorkoutDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  workoutId: string;

  @ApiProperty({ format: "uuid", description: "Participant whose exercises to copy" })
  @IsUUID()
  participantId: string;

  @ApiProperty({ example: "Push day" })
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString()
  @Length(1, 120)
  name: string;
}
