import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsBoolean, IsEnum, IsOptional, IsString } from "class-validator";
import { BodyPart } from "../body-part";

export class CreateExerciseDto {
  @ApiProperty({ example: "Podciąganie" })
  @IsString()
  namePl: string;

  @ApiProperty({ example: "Pull Up" })
  @IsString()
  nameEn: string;

  @ApiPropertyOptional({ example: "Podciąganie na drążku." })
  @IsOptional()
  @IsString()
  descriptionPl?: string;

  @ApiPropertyOptional({ example: "Bodyweight pull-up performed on a bar." })
  @IsOptional()
  @IsString()
  descriptionEn?: string;

  @ApiProperty({ enum: BodyPart, example: BodyPart.BACK })
  @IsEnum(BodyPart)
  bodyPart: BodyPart;

  @ApiPropertyOptional({ default: false, example: true })
  @IsOptional()
  @IsBoolean()
  isBodyweight?: boolean;

  @ApiPropertyOptional({ default: false, example: false })
  @IsOptional()
  @IsBoolean()
  isCardio?: boolean;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  allowWeightIncrement?: boolean;
}
