import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsDateString, IsNumber, Max, Min } from "class-validator";

export class ProfileWeightDto {
  @ApiProperty({ example: "2026-09-03" })
  @IsDateString()
  date: string;

  @ApiProperty({ example: 82.5 })
  @Type(() => Number)
  @IsNumber()
  @Min(20)
  @Max(400)
  weight: number;
}
