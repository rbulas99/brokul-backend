import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayNotEmpty, ArrayUnique, IsArray, IsBoolean, IsDateString, IsOptional, IsString, IsUUID, Matches, MaxLength } from "class-validator";
import { MAX_WORKOUT_PARTICIPANTS } from "../workouts/dto/create-workout.dto";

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

  @ApiPropertyOptional()
  @IsOptional() @IsString() @MaxLength(120)
  name?: string;

  @ApiPropertyOptional({ format: "uuid" })
  @IsOptional() @IsUUID()
  templateId?: string;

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

export class PlanDto {
  @ApiProperty() id: string;
  @ApiProperty() creatorId: string;
  @ApiProperty({ nullable: true }) name: string | null;
  @ApiProperty({ nullable: true }) templateId: string | null;
  @ApiProperty({ nullable: true }) templateName: string | null;
  @ApiProperty() date: string;
  @ApiProperty() from: string;
  @ApiProperty() to: string;
  @ApiProperty() status: "ACCEPTED" | "PENDING";
  @ApiProperty({ type: [MemberDto] }) participants: MemberDto[];
}
