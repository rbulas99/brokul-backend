import { Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import { users } from "../database/schema";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import { UpdateProfileDto } from "./dto/update-profile.dto";

type UserRecord = typeof users.$inferSelect;

@Injectable()
export class ProfileService {
  constructor(private readonly db: DatabaseService) {}

  async getProfile(userId: string) {
    const user = await this.findUser(userId);
    if (!user) throw new AppException(ErrorCode.USER_NOT_FOUND, 404);
    return toProfileResponse(user);
  }

  async updateProfile(userId: string, dto: UpdateProfileDto) {
    await this.ensureUser(userId);
    const [updated] = await this.db.db
      .update(users)
      .set({
        bio: dto.bio ?? null,
        updatedAt: new Date(),
      } as Partial<UserRecord>)
      .where(eq(users.id, userId))
      .returning();
    return toProfileResponse(updated);
  }

  async setAvatar(userId: string, avatarUrl: string) {
    await this.ensureUser(userId);
    const [updated] = await this.db.db
      .update(users)
      .set({
        avatarUrl,
        updatedAt: new Date(),
      } as Partial<UserRecord>)
      .where(eq(users.id, userId))
      .returning();
    return toProfileResponse(updated);
  }

  async removeAvatar(userId: string) {
    await this.ensureUser(userId);
    const [updated] = await this.db.db
      .update(users)
      .set({
        avatarUrl: null,
        updatedAt: new Date(),
      } as Partial<UserRecord>)
      .where(eq(users.id, userId))
      .returning();
    return toProfileResponse(updated);
  }

  private async ensureUser(userId: string) {
    const user = await this.findUser(userId);
    if (!user) throw new AppException(ErrorCode.USER_NOT_FOUND, 404);
  }

  private async findUser(userId: string) {
    const rows = await this.db.db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return rows[0];
  }
}

function toProfileResponse(user: UserRecord) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    emailVerified: user.emailVerified,
    isAdmin: user.isAdmin,
    bio: user.bio,
    avatarUrl: user.avatarUrl,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
