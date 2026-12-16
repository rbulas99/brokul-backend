import { ApiProperty } from "@nestjs/swagger";
import { IsString, IsUUID, MaxLength } from "class-validator";

export class UpdateWorkoutNoteDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  exerciseId: string;

  @ApiProperty({ maxLength: 500, description: "Empty text clears the note." })
  @IsString()
  @MaxLength(500)
  note: string;
}

export class WorkoutNoteResponseDto {
  @ApiProperty({ format: "uuid" })
  exerciseId: string;

  @ApiProperty({ type: String, nullable: true })
  previousNote: string | null;

  @ApiProperty({ type: String, nullable: true })
  nextNote: string | null;
}
