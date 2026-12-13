import { ApiPropertyOptional } from "@nestjs/swagger";
import { Transform } from "class-transformer";
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from "class-validator";
import { WilksCategory } from "../../common/scoring/wilks";

export class UpdateProfileDto {
  @ApiPropertyOptional({ example: "radoslaw" })
  @Transform(({ value }) => (typeof value === "string" ? value.trim() : value))
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(50)
  username?: string;

  @ApiPropertyOptional({ example: "Lubię trening siłowy i bieganie." })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  bio?: string;

  @ApiPropertyOptional({ nullable: true, example: 182 })
  @IsOptional()
  @IsInt()
  @Min(50)
  @Max(260)
  heightCm?: number | null;

  @ApiPropertyOptional({ enum: WilksCategory, nullable: true })
  @IsOptional()
  @IsEnum(WilksCategory)
  wilksCategory?: WilksCategory | null;

  @ApiPropertyOptional({ example: true })
  @IsOptional()
  @IsBoolean()
  isPublicProfile?: boolean;

  @ApiPropertyOptional({
    example: true,
    description: "Whether friends can see custom workout names.",
  })
  @IsOptional()
  @IsBoolean()
  showWorkoutNamesToFriends?: boolean;
}
