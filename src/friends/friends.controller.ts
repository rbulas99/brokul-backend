import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Response } from "express";
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { JwtGuard } from "../auth/jwt.guard";
import {
  paginationHeaders,
  setPaginationHeaders,
} from "../common/pagination/pagination";
import { SearchFriendsDto } from "./dto/search-friends.dto";
import { ListFriendsDto } from "./dto/list-friends.dto";
import { SendFriendRequestDto } from "./dto/send-friend-request.dto";
import { FriendsService } from "./friends.service";
import {
  FriendPreviewDto,
  FriendProfileResponseDto,
  PendingFriendRequestResponseDto,
  SearchFriendResponseDto,
  SendFriendRequestResponseDto,
} from "./responses/friend.response";

@ApiTags("Friends")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("friends")
export class FriendsController {
  constructor(private readonly friends: FriendsService) {}

  @ApiOperation({ summary: "List accepted friends" })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: FriendPreviewDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get()
  async listFriends(
    @Req() req: any,
    @Query() query: ListFriendsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.friends.listFriends(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }

  @ApiOperation({ summary: "List incoming friend requests" })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: PendingFriendRequestResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get("incoming")
  async incoming(
    @Req() req: any,
    @Query() query: ListFriendsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.friends.listIncomingRequests(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }

  @ApiOperation({ summary: "List outgoing friend requests" })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: PendingFriendRequestResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get("outgoing")
  async outgoing(
    @Req() req: any,
    @Query() query: ListFriendsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.friends.listOutgoingRequests(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }

  @ApiOperation({ summary: "Search users by username" })
  @ApiQuery({ name: "search", required: false, type: String, example: "mat" })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: SearchFriendResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get("search")
  async search(
    @Req() req: any,
    @Query() query: SearchFriendsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.friends.search(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }

  @ApiOperation({ summary: "Get accepted friend profile" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: FriendProfileResponseDto })
  @Get(":id")
  async getFriend(@Req() req: any, @Param("id") id: string) {
    return this.friends.getFriendProfile(req.user.id, id);
  }

  @ApiOperation({ summary: "Send a friend request" })
  @ApiBody({ type: SendFriendRequestDto })
  @ApiCreatedResponse({ type: SendFriendRequestResponseDto })
  @Post("requests")
  async sendRequest(@Req() req: any, @Body() dto: SendFriendRequestDto) {
    return this.friends.sendRequest(req.user.id, dto.userId);
  }

  @ApiOperation({ summary: "Accept an incoming friend request" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ description: "Friend request accepted" })
  @Post("requests/:id/accept")
  async accept(@Req() req: any, @Param("id") id: string) {
    return this.friends.acceptRequest(req.user.id, id);
  }

  @ApiOperation({ summary: "Decline an incoming friend request" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiNoContentResponse({ description: "Friend request declined" })
  @HttpCode(204)
  @Post("requests/:id/decline")
  async decline(@Req() req: any, @Param("id") id: string) {
    await this.friends.declineRequest(req.user.id, id);
  }

  @ApiOperation({ summary: "Cancel an outgoing friend request" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiNoContentResponse({ description: "Friend request canceled" })
  @HttpCode(204)
  @Delete("requests/:id")
  async cancel(@Req() req: any, @Param("id") id: string) {
    await this.friends.cancelRequest(req.user.id, id);
  }

  @ApiOperation({ summary: "Remove a friend by user id" })
  @ApiParam({ name: "userId", format: "uuid" })
  @ApiNoContentResponse({ description: "Friend removed" })
  @HttpCode(204)
  @Delete(":userId")
  async remove(@Req() req: any, @Param("userId") userId: string) {
    await this.friends.removeFriend(req.user.id, userId);
  }
}
