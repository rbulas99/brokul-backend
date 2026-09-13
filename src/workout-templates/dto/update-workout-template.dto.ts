import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, Length } from "class-validator";

export class UpdateWorkoutTemplateDto {
  @ApiPropertyOptional({ example: "Push day" })
  @IsOptional()
  @IsString()
  @Length(1, 120)
  name?: string;

  @ApiPropertyOptional({ nullable: true, example: "Chest and shoulders" })
  @IsOptional()
  @IsString()
  @Length(0, 1000)
  description?: string | null;
}
