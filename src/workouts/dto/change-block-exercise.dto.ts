import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

export class ChangeBlockExerciseDto {
  @ApiProperty({ format: "uuid" })
  @IsUUID()
  exerciseId: string;
}
