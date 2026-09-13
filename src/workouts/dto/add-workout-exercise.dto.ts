import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

export class AddWorkoutExerciseDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  exerciseId: string;
}
