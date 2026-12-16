import { ApiProperty } from "@nestjs/swagger";
import { BodyPart } from "../../exercises/body-part";

export class TemplateExercisePreviewDto {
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

  @ApiProperty({ example: false })
  allowWeightIncrement: boolean;
}

export class WorkoutTemplateExerciseResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: 1 })
  position: number;

  @ApiProperty({ example: 3, minimum: 0 })
  setsCount: number;

  @ApiProperty({ type: TemplateExercisePreviewDto })
  exercise: TemplateExercisePreviewDto;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;

  @ApiProperty({ format: "date-time" })
  updatedAt: Date;
}

export class WorkoutTemplateResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: false, description: "Shared with the current user" })
  isShared: boolean;

  @ApiProperty({ example: "Push day" })
  name: string;

  @ApiProperty({ nullable: true, example: "Chest and shoulders" })
  description: string | null;

  @ApiProperty({ type: WorkoutTemplateExerciseResponseDto, isArray: true })
  exercises: WorkoutTemplateExerciseResponseDto[];

  @ApiProperty({ format: "date-time" })
  createdAt: Date;

  @ApiProperty({ format: "date-time" })
  updatedAt: Date;
}

export class WorkoutTemplateListItemResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: false, description: "Shared with the current user" })
  isShared: boolean;

  @ApiProperty({ example: "Push day" })
  name: string;

  @ApiProperty({ nullable: true, example: "Chest and shoulders" })
  description: string | null;

  @ApiProperty({ example: 4 })
  exercisesCount: number;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;

  @ApiProperty({ format: "date-time" })
  updatedAt: Date;
}

export class TemplateFriendResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty()
  username: string;

  @ApiProperty()
  shared: boolean;
}
