import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

export class WorkoutTemplateExerciseDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  exerciseId: string;
}
