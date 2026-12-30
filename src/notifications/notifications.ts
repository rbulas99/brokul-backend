import { Body, Controller, Get, Header, Injectable, Patch, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiProperty, ApiTags } from "@nestjs/swagger";
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsUUID } from "class-validator";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { JwtGuard } from "../auth/jwt.guard";
import { avatarPath } from "../common/avatar";
import { normalizePagination } from "../common/pagination/pagination";
import { DatabaseService } from "../database/database.service";
import { notifications, users } from "../database/schema";
import { ListFriendsDto } from "../friends/dto/list-friends.dto";

type Transaction = Parameters<Parameters<DatabaseService["db"]["transaction"]>[0]>[0];
type Kind = "friendRequest" | "friendAccepted" | "friendDeclined" | "friendCancelled" | "friendRemoved"
  | "planInvitation" | "planAccepted" | "planDeclined" | "planCancelled" | "planRemoved" | "planChanged";

export async function notify(tx: Transaction, kind: Kind, actorId: string, recipientId: string, planId?: string) {
  if (actorId === recipientId) return;
  await tx.execute(sql`
    INSERT INTO notifications(recipient_id, actor_id, kind, plan_id, plan_name)
    VALUES (${recipientId}, ${actorId}, ${kind}, ${planId ?? null},
      (SELECT name FROM planned_workouts WHERE id=${planId ?? null}))
  `);
}

class ReadDto {
  @ApiProperty({ type: [String] })
  @IsArray() @ArrayNotEmpty() @ArrayMaxSize(100) @IsUUID("4", { each: true })
  ids: string[];
}

@Injectable()
export class NotificationsService {
  constructor(private readonly db: DatabaseService) {}

  async unread(userId: string) {
    const [result] = await this.db.db.select({ unread: sql<number>`count(*)::int` }).from(notifications)
      .where(and(eq(notifications.recipientId, userId), isNull(notifications.readAt)));
    return result;
  }

  async list(userId: string, query: ListFriendsDto) {
    const { limit, offset } = normalizePagination(query);
    const rows = await this.db.db.select({
      id: notifications.id, kind: notifications.kind, createdAt: notifications.createdAt,
      readAt: notifications.readAt, planName: notifications.planName,
      actorId: users.id, username: users.username, avatarUrl: users.avatarUrl,
      planId: sql<string | null>`CASE WHEN EXISTS (SELECT 1 FROM planned_workout_members m
        JOIN planned_workouts p ON p.id=m.plan_id WHERE p.id=${notifications.planId}
        AND m.user_id=${userId} AND m.status IN ('PENDING','ACCEPTED') AND p.ends_at>now())
        THEN ${notifications.planId} END`,
    }).from(notifications).innerJoin(users, eq(users.id, notifications.actorId))
      .where(eq(notifications.recipientId, userId))
      .orderBy(desc(notifications.createdAt), desc(notifications.id)).offset(offset).limit(limit + 1);
    return {
      items: rows.slice(0, limit).map(row => ({ ...row, avatarUrl: avatarPath(row.avatarUrl) })),
      hasMore: rows.length > limit,
    };
  }

  async read(userId: string, ids: string[]) {
    await this.db.db.update(notifications).set({ readAt: new Date() } as Partial<typeof notifications.$inferSelect>)
      .where(and(eq(notifications.recipientId, userId), inArray(notifications.id, ids), isNull(notifications.readAt)));
    return this.unread(userId);
  }
}

@ApiTags("Notifications")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("notifications")
export class NotificationsController {
  constructor(private readonly inbox: NotificationsService) {}

  @Get()
  @Header("Cache-Control", "private, no-store")
  list(@Req() req: any, @Query() query: ListFriendsDto) {
    return this.inbox.list(req.user.id, query);
  }

  @Get("unread")
  @Header("Cache-Control", "private, no-store")
  unread(@Req() req: any) {
    return this.inbox.unread(req.user.id);
  }

  @Patch("read")
  read(@Req() req: any, @Body() dto: ReadDto) {
    return this.inbox.read(req.user.id, dto.ids);
  }
}
