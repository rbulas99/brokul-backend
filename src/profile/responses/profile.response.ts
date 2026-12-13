import { ApiProperty } from "@nestjs/swagger";
import { WilksCategory } from "../../common/scoring/wilks";

export class ProfileResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "radoslaw" })
  username: string;

  @ApiProperty({ example: "rado@example.com" })
  email: string;

  @ApiProperty({ example: true })
  emailVerified: boolean;

  @ApiProperty({ example: false })
  isAdmin: boolean;

  @ApiProperty({ nullable: true, example: "Lubię trening siłowy i bieganie." })
  bio: string | null;

  @ApiProperty({ nullable: true, example: "/uploads/avatars/user-id.jpg" })
  avatarUrl: string | null;

  @ApiProperty({ nullable: true, example: 182 })
  heightCm: number | null;

  @ApiProperty({ enum: WilksCategory, nullable: true })
  wilksCategory: WilksCategory | null;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;

  @ApiProperty({ format: "date-time" })
  updatedAt: Date;

  @ApiProperty({ example: true })
  showWorkoutNamesToFriends: boolean;
}
