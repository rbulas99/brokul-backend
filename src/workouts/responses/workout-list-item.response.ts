import { ApiProperty } from "@nestjs/swagger";
import { WorkoutStatus } from "../workout-status";
import { WorkoutUserResponseDto } from "./workout.response";

export class WorkoutHistoryParticipantDto extends WorkoutUserResponseDto {
  @ApiProperty({ example: "/assets/default-avatar.png" })
  avatarUrl: string;
}

export class WorkoutHistorySummaryDto {
  @ApiProperty({ nullable: true, format: "date-time" })
  startedAt: Date | null;

  @ApiProperty({ nullable: true, format: "date-time" })
  completedAt: Date | null;

  @ApiProperty({ type: WorkoutHistoryParticipantDto, isArray: true })
  participants: WorkoutHistoryParticipantDto[];

  @ApiProperty({ type: Number, nullable: true, example: 3600 })
  durationSeconds: number | null;

  @ApiProperty({ example: 4, description: "Distinct exercises with recorded sets for this participant" })
  exerciseCount: number;

  @ApiProperty({ example: 20, description: "Recorded sets for this participant, including warm-ups" })
  setCount: number;
}

export class WorkoutListItemResponseDto extends WorkoutHistorySummaryDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Push day" })
  name: string;

  @ApiProperty({ enum: WorkoutStatus, example: WorkoutStatus.ACTIVE })
  status: WorkoutStatus;

  @ApiProperty({ example: 4 })
  blocksCount: number;
}
