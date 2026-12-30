import { notify } from "../notifications/notifications";
import { historySummaryColumns, toHistorySummary } from "../workouts/history-summary";
import { maskWorkoutName } from "../workouts/workout-name";
import { Injectable } from "@nestjs/common";
import { and, eq, or, sql } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import { friendships, userWeights } from "../database/schema";
import { UsersService } from "../users/users.service";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import {
  createPaginationMeta,
  normalizePagination,
  PaginationMeta,
} from "../common/pagination/pagination";
import { ListFriendsDto } from "./dto/list-friends.dto";
import { SearchFriendsDto } from "./dto/search-friends.dto";
import { FriendshipStatus } from "./friendship-status";
import { WorkoutStatus } from "../workouts/workout-status";

type FriendshipRecord = typeof friendships.$inferSelect;
type UserPreview = { id: string; username: string; avatarUrl: string | null };
type Paginated<T> = { items: T[]; meta: PaginationMeta };

@Injectable()
export class FriendsService {
  constructor(
    private readonly db: DatabaseService,
    private readonly usersService: UsersService,
  ) {}

  async listFriends(
    currentUserId: string,
    query: ListFriendsDto,
  ): Promise<Paginated<UserPreview>> {
    const pagination = normalizePagination(query);
    const result = await this.db.db.execute(sql`
      SELECT
        u.id AS user_id,
        u.username,
        u.avatar_url
      FROM friendships f
      JOIN users u ON u.id = CASE
        WHEN f.sender_id = ${currentUserId} THEN f.receiver_id
        ELSE f.sender_id
      END
      WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      AND f.status = ${FriendshipStatus.ACCEPTED}
      ORDER BY u.username ASC
      LIMIT ${pagination.limit}
      OFFSET ${pagination.offset}
    `);

    const totalResult = await this.db.db.execute(sql`
      SELECT COUNT(*)::int AS total_count
      FROM friendships f
      WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      AND f.status = ${FriendshipStatus.ACCEPTED}
    `);
    const totalCount = Number(getRows(totalResult)[0]?.total_count ?? 0);

    return {
      items: getRows(result).map((row) => toUserPreview(row)),
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  async listIncomingRequests(
    currentUserId: string,
    query: ListFriendsDto,
  ): Promise<Paginated<ReturnType<typeof toPendingRequest>>> {
    const pagination = normalizePagination(query);
    const result = await this.db.db.execute(sql`
      SELECT
        f.id AS request_id,
        f.sender_id,
        f.receiver_id,
        f.created_at,
        u.id AS user_id,
        u.username,
        u.avatar_url
      FROM friendships f
      JOIN users u ON u.id = f.sender_id
      WHERE f.receiver_id = ${currentUserId}
      AND f.status = ${FriendshipStatus.PENDING}
      ORDER BY f.created_at DESC
      LIMIT ${pagination.limit}
      OFFSET ${pagination.offset}
    `);

    const totalResult = await this.db.db.execute(sql`
      SELECT COUNT(*)::int AS total_count
      FROM friendships f
      WHERE f.receiver_id = ${currentUserId}
      AND f.status = ${FriendshipStatus.PENDING}
    `);
    const totalCount = Number(getRows(totalResult)[0]?.total_count ?? 0);

    return {
      items: getRows(result).map((row) => toPendingRequest(row)),
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  async listOutgoingRequests(
    currentUserId: string,
    query: ListFriendsDto,
  ): Promise<Paginated<ReturnType<typeof toPendingRequest>>> {
    const pagination = normalizePagination(query);
    const result = await this.db.db.execute(sql`
      SELECT
        f.id AS request_id,
        f.sender_id,
        f.receiver_id,
        f.created_at,
        u.id AS user_id,
        u.username,
        u.avatar_url
      FROM friendships f
      JOIN users u ON u.id = f.receiver_id
      WHERE f.sender_id = ${currentUserId}
      AND f.status = ${FriendshipStatus.PENDING}
      ORDER BY f.created_at DESC
      LIMIT ${pagination.limit}
      OFFSET ${pagination.offset}
    `);

    const totalResult = await this.db.db.execute(sql`
      SELECT COUNT(*)::int AS total_count
      FROM friendships f
      WHERE f.sender_id = ${currentUserId}
      AND f.status = ${FriendshipStatus.PENDING}
    `);
    const totalCount = Number(getRows(totalResult)[0]?.total_count ?? 0);

    return {
      items: getRows(result).map((row) => toPendingRequest(row)),
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  async search(currentUserId: string, query: SearchFriendsDto) {
    const pagination = normalizePagination(query);
    const search = `%${query.search?.trim() ?? ""}%`;

    const result = await this.db.db.execute(sql`
      SELECT
        u.id,
        u.username,
        u.avatar_url,
        CASE
          WHEN f.status = 'ACCEPTED' THEN 'FRIEND'
          WHEN f.status = 'PENDING' AND f.sender_id = ${currentUserId} THEN 'REQUEST_SENT'
          WHEN f.status = 'PENDING' AND f.receiver_id = ${currentUserId} THEN 'REQUEST_RECEIVED'
          ELSE 'NONE'
        END AS friendship_status
      FROM users u
      LEFT JOIN friendships f ON (
        (f.sender_id = ${currentUserId} AND f.receiver_id = u.id)
        OR
        (f.receiver_id = ${currentUserId} AND f.sender_id = u.id)
      )
      WHERE u.id <> ${currentUserId}
      AND u.username ILIKE ${search}
      ORDER BY u.username ASC
      LIMIT ${pagination.limit}
      OFFSET ${pagination.offset}
    `);

    const totalResult = await this.db.db.execute(sql`
      SELECT COUNT(*)::int AS total_count
      FROM users u
      WHERE u.id <> ${currentUserId}
      AND u.username ILIKE ${search}
    `);
    const totalCount = Number(getRows(totalResult)[0]?.total_count ?? 0);

    return {
      items: getRows(result).map((row) => ({
        id: row.id,
        username: row.username,
        avatarUrl: row.avatar_url,
        friendshipStatus: row.friendship_status,
      })),
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  async getFriendProfile(currentUserId: string, friendUserId: string) {
    const result = await this.db.db.execute(sql`
      SELECT
        u.id,
        u.username,
        u.bio,
        u.avatar_url,
        u.height_cm,
        u.show_workout_names_to_friends
      FROM friendships f
      JOIN users u ON u.id = CASE
        WHEN f.sender_id = ${currentUserId} THEN f.receiver_id
        ELSE f.sender_id
      END
      WHERE (f.sender_id = ${currentUserId} OR f.receiver_id = ${currentUserId})
      AND f.status = ${FriendshipStatus.ACCEPTED}
      AND u.id = ${friendUserId}
      LIMIT 1
    `);
    const friend = getRows(result)[0];
    if (!friend) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);

    const [weightHistory, recentWorkouts] = await Promise.all([
      this.getFriendWeightHistory(friendUserId),
      this.getFriendRecentWorkouts(
        currentUserId,
        friendUserId,
        Boolean(friend.show_workout_names_to_friends),
      ),
    ]);

    return {
      id: friend.id,
      username: friend.username,
      bio: friend.bio,
      avatarUrl: friend.avatar_url,
      heightCm: friend.height_cm,
      showWorkoutNamesToFriends: friend.show_workout_names_to_friends,
      weightHistory,
      recentWorkouts,
    };
  }

  async sendRequest(currentUserId: string, targetUserId: string) {
    if (currentUserId === targetUserId) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_SELF, 400);
    }

    const target = await this.usersService.findById(targetUserId);
    if (!target) throw new AppException(ErrorCode.USER_NOT_FOUND, 404);

    return this.db.db.transaction(async (tx) => {
      const existing = await this.findPair(tx, currentUserId, targetUserId);

      if (existing?.status === FriendshipStatus.ACCEPTED) {
        throw new AppException(ErrorCode.FRIEND_ALREADY_EXISTS, 400);
      }

      if (existing?.status === FriendshipStatus.PENDING) {
        if (existing.senderId === currentUserId) {
          throw new AppException(ErrorCode.FRIEND_REQUEST_ALREADY_SENT, 400);
        }

        const [accepted] = await tx
          .update(friendships)
          .set({
            status: FriendshipStatus.ACCEPTED,
            updatedAt: new Date(),
          } as Partial<FriendshipRecord>)
          .where(and(eq(friendships.id, existing.id), eq(friendships.status, FriendshipStatus.PENDING)))
          .returning();
        if (!accepted) throw new AppException(ErrorCode.FRIENDSHIP_CONFLICT, 409);
        await notify(tx, "friendAccepted", currentUserId, targetUserId);
        return toRequestResponse(accepted, target);
      }

      try {
        const [created] = await tx
          .insert(friendships)
          .values({
            senderId: currentUserId,
            receiverId: targetUserId,
            status: FriendshipStatus.PENDING,
          })
          .returning();
        await notify(tx, "friendRequest", currentUserId, targetUserId);
        return toRequestResponse(created, target);
      } catch (err: any) {
        if (err?.code === "23505") {
          throw new AppException(ErrorCode.FRIENDSHIP_CONFLICT, 409);
        }
        throw err;
      }
    });
  }

  async acceptRequest(currentUserId: string, requestId: string) {
    const request = await this.findRequest(requestId);
    if (!request) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
    }
    if (request.receiverId !== currentUserId) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_RECEIVER, 403);
    }
    if (request.status !== FriendshipStatus.PENDING) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
    }

    return this.db.db.transaction(async tx => {
      const [accepted] = await tx.update(friendships)
        .set({ status: FriendshipStatus.ACCEPTED, updatedAt: new Date() } as Partial<FriendshipRecord>)
        .where(and(eq(friendships.id, requestId), eq(friendships.status, FriendshipStatus.PENDING)))
        .returning();
      if (!accepted) throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
      await notify(tx, "friendAccepted", currentUserId, accepted.senderId);
      return accepted;
    });
  }

  async declineRequest(currentUserId: string, requestId: string) {
    const request = await this.findRequest(requestId);
    if (!request) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
    }
    if (request.receiverId !== currentUserId) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_RECEIVER, 403);
    }
    if (request.status !== FriendshipStatus.PENDING) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
    }

    await this.db.db.transaction(async tx => {
      const [deleted] = await tx.delete(friendships)
        .where(and(eq(friendships.id, requestId), eq(friendships.status, FriendshipStatus.PENDING))).returning();
      if (!deleted) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);
      await notify(tx, "friendDeclined", currentUserId, request.senderId);
    });
  }

  async cancelRequest(currentUserId: string, requestId: string) {
    const request = await this.findRequest(requestId);
    if (!request) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
    }
    if (request.senderId !== currentUserId) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_SENDER, 403);
    }
    if (request.status !== FriendshipStatus.PENDING) {
      throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
    }

    await this.db.db.transaction(async tx => {
      const [deleted] = await tx.delete(friendships)
        .where(and(eq(friendships.id, requestId), eq(friendships.status, FriendshipStatus.PENDING))).returning();
      if (!deleted) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);
      await notify(tx, "friendCancelled", currentUserId, request.receiverId);
    });
  }

  async removeFriend(currentUserId: string, friendUserId: string) {
    const existing = await this.findPair(
      this.db.db,
      currentUserId,
      friendUserId,
      FriendshipStatus.ACCEPTED,
    );
    if (!existing) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);

    await this.db.db.transaction(async tx => {
      const [deleted] = await tx.delete(friendships)
        .where(and(eq(friendships.id, existing.id), eq(friendships.status, FriendshipStatus.ACCEPTED))).returning();
      if (!deleted) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);
      await notify(tx, "friendRemoved", currentUserId, friendUserId);
    });
  }

  private async getFriendWeightHistory(friendUserId: string) {
    const rows = await this.db.db
      .select()
      .from(userWeights)
      .where(eq(userWeights.userId, friendUserId))
      .orderBy(sql`${userWeights.date} DESC`);
    return rows.map((row) => ({
      id: row.id,
      date: row.date,
      weight: Number(row.weight),
    }));
  }

  private async getFriendRecentWorkouts(
    currentUserId: string,
    friendUserId: string,
    showWorkoutNamesToFriends: boolean,
  ) {
    const result = await this.db.db.execute(sql`
      SELECT
        w.id,
        w.name,
        w.status,
        w.started_at,
        w.completed_at,
        ${historySummaryColumns(friendUserId, currentUserId)},
        COUNT(DISTINCT wb.id)::int AS blocks_count
      FROM workouts w
      JOIN workout_participants wp
        ON wp.workout_id = w.id
        AND wp.user_id = ${friendUserId}
      LEFT JOIN workout_blocks wb ON wb.workout_id = w.id
      WHERE w.status <> ${WorkoutStatus.REMOVED}
      ${showWorkoutNamesToFriends ? sql`AND w.name IS NOT NULL` : sql``}
      GROUP BY w.id
      ORDER BY COALESCE(w.completed_at, w.started_at, w.created_at) DESC
      LIMIT 5
    `);

    return getRows(result).map(row => ({
      id: row.id,
      name: showWorkoutNamesToFriends ? row.name : maskWorkoutName(row.name),
      status: row.status,
      ...toHistorySummary(row),
      blocksCount: Number(row.blocks_count ?? 0),
    }));
  }

  private async findRequest(id: string) {
    const rows = await this.db.db
      .select()
      .from(friendships)
      .where(eq(friendships.id, id))
      .limit(1);
    return rows[0];
  }

  private async findPair(
    db: any,
    firstUserId: string,
    secondUserId: string,
    status?: FriendshipStatus,
  ) {
    const conditions = [
      or(
        and(
          eq(friendships.senderId, firstUserId),
          eq(friendships.receiverId, secondUserId),
        ),
        and(
          eq(friendships.senderId, secondUserId),
          eq(friendships.receiverId, firstUserId),
        ),
      ),
    ];

    if (status) conditions.push(eq(friendships.status, status));

    const rows = await db
      .select()
      .from(friendships)
      .where(and(...conditions))
      .limit(1);
    return rows[0] as FriendshipRecord | undefined;
  }
}

function getRows(result: any): any[] {
  return Array.isArray(result) ? result : (result.rows ?? []);
}

function toUserPreview(row: any): UserPreview {
  return {
    id: row.user_id,
    username: row.username,
    avatarUrl: row.avatar_url,
  };
}

function toPendingRequest(row: any) {
  return {
    requestId: row.request_id,
    user: toUserPreview(row),
    createdAt: row.created_at,
  };
}

function toRequestResponse(friendship: FriendshipRecord, user: UserPreview) {
  return {
    id: friendship.id,
    status: friendship.status,
    user: {
      id: user.id,
      username: user.username,
      avatarUrl: user.avatarUrl,
    },
    createdAt: friendship.createdAt,
  };
}
