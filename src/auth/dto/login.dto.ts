import { ApiProperty } from "@nestjs/swagger";
import { IsString, MinLength } from "class-validator";

export class LoginDto {
  @ApiProperty({ example: "radoslaw" })
  @IsString()
  username: string;

  @ApiProperty({ minLength: 8, example: "supersecret" })
  @IsString()
  @MinLength(8)
  password: string;
}
