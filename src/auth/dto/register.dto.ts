import { ApiProperty } from "@nestjs/swagger";
import { IsEmail, IsString, MinLength } from "class-validator";

export class RegisterDto {
  @ApiProperty({ example: "radoslaw" })
  @IsString()
  username: string;

  @ApiProperty({ example: "rado@example.com" })
  @IsEmail()
  email: string;

  @ApiProperty({ minLength: 8, example: "supersecret" })
  @IsString()
  @MinLength(8)
  password: string;
}
