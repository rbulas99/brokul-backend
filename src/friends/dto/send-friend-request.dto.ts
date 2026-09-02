import { ApiProperty } from "@nestjs/swagger";
import { IsUUID } from "class-validator";

export class SendFriendRequestDto {
  @ApiProperty({ format: "uuid", example: "6f0d4f1a-6a71-4f8e-8f4e-ec5578d7701c" })
  @IsUUID()
  userId: string;
}
