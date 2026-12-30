import { ApiProperty, ApiPropertyOptional, PartialType, PickType } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsObject, ValidateIf, ValidateNested, IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength } from "class-validator";
import { MAX_WORKOUT_PARTICIPANTS } from "../workouts/dto/create-workout.dto";

import { Transform, Type } from "class-transformer";
import { WorkoutTemplateExerciseDto } from "../workout-templates/dto/workout-template-exercise.dto";

const time = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreatePlanDto {
  @ApiProperty({ format: "date" })
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  date: string;

  @ApiProperty({ example: "17:00", description: "Europe/Warsaw" })
  @Matches(time)
  from: string;

  @ApiProperty({ example: "18:30", description: "Europe/Warsaw" })
  @Matches(time)
  to: string;

  @ApiProperty()
  @Transform(({ value }) => typeof value === "string" ? value.trim() : value)
  @IsString() @Matches(/\S/) @MaxLength(120)
  name: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional() @IsString() @MaxLength(1000)
  description?: string | null;

  @ApiPropertyOptional({ format: "uuid", description: "Completed workout" })
  @IsOptional() @IsUUID()
  repeatWorkoutId?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional() @IsUUID()
  repeatParticipantId?: string;

  @ApiPropertyOptional({ type: [WorkoutTemplateExerciseDto], description: "Ordered list. On PATCH replaces all exercises." })
  @ValidateIf((_, value) => value !== undefined)
  @IsArray() @IsObject({ each: true }) @ValidateNested({ each: true })
  @Type(() => WorkoutTemplateExerciseDto)
  exercises?: WorkoutTemplateExerciseDto[];

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional() @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray() @ArrayUnique() @ArrayMaxSize(MAX_WORKOUT_PARTICIPANTS - 1)
  @IsUUID("4", { each: true })
  participants?: string[];
}

export class UpdatePlanDto extends PartialType(PickType(CreatePlanDto,
  ["name", "description", "date", "from", "to", "exercises"] as const),
  { skipNullProperties: false }) {}

export class InviteDto {
  @ApiProperty({ type: [String] })
  @IsArray() @ArrayNotEmpty() @ArrayUnique() @ArrayMaxSize(MAX_WORKOUT_PARTICIPANTS - 1)
  @IsUUID("4", { each: true })
  participants: string[];
}

export class RespondDto {
  @ApiProperty()
  @IsBoolean()
  attending: boolean;
}

class MemberDto {
  @ApiProperty() id: string;
  @ApiProperty() username: string;
  @ApiProperty() avatarUrl: string;
  @ApiProperty() status: "PENDING" | "ACCEPTED" | "DECLINED";
}

class PlanExerciseDto {
  @ApiProperty() id: string;
  @ApiProperty() exerciseId: string;
  @ApiProperty() position: number;
  @ApiProperty() setsCount: number;
  @ApiProperty() namePl: string;
  @ApiProperty() nameEn: string;
}

export class PlanDto {
  @ApiProperty() id: string;
  @ApiProperty() creatorId: string;
  @ApiProperty() name: string;
  @ApiProperty({ nullable: true }) description: string | null;
  @ApiProperty({ nullable: true }) repeatWorkoutId: string | null;
  @ApiProperty({ type: [PlanExerciseDto] }) exercises: PlanExerciseDto[];
  @ApiProperty({ nullable: true }) templateId: string | null;
  @ApiProperty({ nullable: true }) templateName: string | null;
  @ApiProperty() isToday: boolean;
  @ApiProperty() date: string;
  @ApiProperty() from: string;
  @ApiProperty() to: string;
  @ApiProperty() status: "ACCEPTED" | "PENDING";
  @ApiProperty({ type: [MemberDto] }) participants: MemberDto[];
}

export class PlanDateDto extends PickType(CreatePlanDto, ["date"] as const) {}
