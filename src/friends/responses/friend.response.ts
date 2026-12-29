import { ApiProperty } from "@nestjs/swagger";
import { FriendSearchStatus, FriendshipStatus } from "../friendship-status";
import { WorkoutListItemResponseDto } from "../../workouts/responses/workout-list-item.response";

export class FriendPreviewDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "kuba" })
  username: string;

  @ApiProperty({ nullable: true, example: "/uploads/avatars/user-id.jpg" })
  avatarUrl: string | null;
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

export class FriendWeightHistoryResponseDto {
  @ApiProperty({ format: "uuid" })
  id: string;

  @ApiProperty({ example: "2026-09-03" })
  date: string;

  @ApiProperty({ example: 82.5 })
  weight: number;
}

export class FriendRecentWorkoutResponseDto extends WorkoutListItemResponseDto {}

export class FriendProfileResponseDto extends FriendPreviewDto {
  @ApiProperty({ nullable: true, example: "Lubię trening siłowy i bieganie." })
  bio: string | null;

  @ApiProperty({ nullable: true, example: 182 })
  heightCm: number | null;

  @ApiProperty({ type: FriendWeightHistoryResponseDto, isArray: true })
  weightHistory: FriendWeightHistoryResponseDto[];

  @ApiProperty({ type: FriendRecentWorkoutResponseDto, isArray: true })
  recentWorkouts: FriendRecentWorkoutResponseDto[];

  @ApiProperty({ example: true })
  showWorkoutNamesToFriends: boolean;
}
