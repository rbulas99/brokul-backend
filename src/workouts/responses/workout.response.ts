import { ApiProperty } from "@nestjs/swagger";
import { BodyPart } from "../../exercises/body-part";
import { WorkoutStatus } from "../workout-status";

export class WorkoutUserResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "mati" })
  username: string;
}

export class WorkoutExercisePreviewDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Wyciskanie sztangi" })
  namePl: string;

  @ApiProperty({ example: "Barbell Bench Press" })
  nameEn: string;

  @ApiProperty({ enum: BodyPart, example: BodyPart.CHEST })
  bodyPart: BodyPart;

  @ApiProperty({ example: false })
  isBodyweight: boolean;

  @ApiProperty({ example: false })
  isCardio: boolean;

  @ApiProperty({
    example: false,
    description: "Whether the exercise enables the user's weight increment.",
  })
  allowWeightIncrement: boolean;
}

export class WorkoutBlockExerciseResponseDto {
  @ApiProperty({ type: WorkoutUserResponseDto })
  user: WorkoutUserResponseDto;

  @ApiProperty({ type: WorkoutExercisePreviewDto })
  exercise: WorkoutExercisePreviewDto;

  @ApiProperty({ type: () => WorkoutSetResponseDto, isArray: true })
  sets: WorkoutSetResponseDto[];

  @ApiProperty({ type: () => WorkoutSetResponseDto, isArray: true })
  previousSets: WorkoutSetResponseDto[];
}

export class WorkoutSetResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: 1 })
  position: number;

  @ApiProperty({ nullable: true, example: 10 })
  reps: number | null;

  @ApiProperty({ nullable: true, example: 82.5 })
  weight: number | null;

  @ApiProperty({ nullable: true, example: 120 })
  durationSeconds: number | null;

  @ApiProperty({ example: false })
  isWarming: boolean;

  @ApiProperty({ example: false, description: "Copied values awaiting set save or workout completion." })
  isPrefilled: boolean;

  @ApiProperty({
    example: false,
    description:
      "Personal best: the set establishes a new estimated 1RM for this exercise.",
  })
  isPb: boolean;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;

  @ApiProperty({ format: "date-time" })
  updatedAt: Date;
}

export class WorkoutBlockResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: 1 })
  position: number;

  @ApiProperty({ type: WorkoutBlockExerciseResponseDto, isArray: true })
  exercises: WorkoutBlockExerciseResponseDto[];
}

export class WorkoutResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "Push day" })
  name: string;

  @ApiProperty({ format: "uuid" })
  createdBy: string;

  @ApiProperty({ example: false, description: "Repeated workout. Leave empty set inputs blank even when history exists." })
  isRepeat: boolean;

  @ApiProperty({ enum: WorkoutStatus, example: WorkoutStatus.ACTIVE })
  status: WorkoutStatus;

  @ApiProperty({ nullable: true, format: "date-time" })
  startedAt: Date | null;

  @ApiProperty({ nullable: true, format: "date-time" })
  completedAt: Date | null;

  @ApiProperty({ type: WorkoutUserResponseDto, isArray: true })
  participants: WorkoutUserResponseDto[];

  @ApiProperty({ type: WorkoutBlockResponseDto, isArray: true })
  blocks: WorkoutBlockResponseDto[];
}
