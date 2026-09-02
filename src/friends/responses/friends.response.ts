import { ApiProperty } from "@nestjs/swagger";
import { FriendPreviewDto, PendingFriendRequestResponseDto } from "./friend.response";

export class FriendsListResponseDto {
  @ApiProperty({ type: FriendPreviewDto, isArray: true })
  items: FriendPreviewDto[];
}

export class IncomingFriendRequestsResponseDto {
  @ApiProperty({ type: PendingFriendRequestResponseDto, isArray: true })
  items: PendingFriendRequestResponseDto[];
}

export class OutgoingFriendRequestsResponseDto {
  @ApiProperty({ type: PendingFriendRequestResponseDto, isArray: true })
  items: PendingFriendRequestResponseDto[];
}
