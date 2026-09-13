import { ApiProperty } from "@nestjs/swagger";
import { WorkoutStatus } from "../workout-status";
import { WorkoutUserResponseDto } from "./workout.response";

export class WorkoutListItemResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Push day" })
  name: string;

  @ApiProperty({ enum: WorkoutStatus, example: WorkoutStatus.ACTIVE })
  status: WorkoutStatus;

  @ApiProperty({ nullable: true, format: "date-time" })
  startedAt: Date | null;

  @ApiProperty({ nullable: true, format: "date-time" })
  completedAt: Date | null;

  @ApiProperty({ type: WorkoutUserResponseDto, isArray: true })
  participants: WorkoutUserResponseDto[];

  @ApiProperty({ example: 4 })
  blocksCount: number;
}
