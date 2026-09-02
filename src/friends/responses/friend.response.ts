import { ApiProperty } from "@nestjs/swagger";
import { FriendSearchStatus, FriendshipStatus } from "../friendship-status";

export class FriendPreviewDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "kuba" })
  username: string;
}

export class PendingFriendRequestResponseDto {
  @ApiProperty({ format: "uuid" })
  requestId: string;

  @ApiProperty({ type: FriendPreviewDto })
  user: FriendPreviewDto;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;
}

export class SendFriendRequestResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ enum: FriendshipStatus, example: FriendshipStatus.PENDING })
  status: FriendshipStatus;

  @ApiProperty({ type: FriendPreviewDto })
  user: FriendPreviewDto;

  @ApiProperty({ format: "date-time" })
  createdAt: Date;
}

export class SearchFriendResponseDto extends FriendPreviewDto {
  @ApiProperty({ enum: FriendSearchStatus, example: FriendSearchStatus.NONE })
  friendshipStatus: FriendSearchStatus;
}
