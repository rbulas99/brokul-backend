import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsOptional, IsString, MaxLength } from "class-validator";

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: "Lubię trening siłowy i bieganie." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;
}
