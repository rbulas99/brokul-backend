import { Injectable } from "@nestjs/common";
import { and, count, desc, eq } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import { users, userWeights } from "../database/schema";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import {
  createPaginationMeta,
  normalizePagination,
} from "../common/pagination/pagination";
import { ListProfileWeightsDto } from "./dto/list-profile-weights.dto";
import { ProfileWeightDto } from "./dto/profile-weight.dto";
import { UpdateProfileDto } from "./dto/update-profile.dto";

type UserRecord = typeof users.$inferSelect;
type UserWeightRecord = typeof userWeights.$inferSelect;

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
    const updatePayload: Partial<UserRecord> = {
      updatedAt: new Date(),
    };
    if (dto.username !== undefined) {
      const username = dto.username.trim();
      const usernameCi = username.toLowerCase();
      const existingRows = await this.db.db
        .select()
        .from(users)
        .where(eq(users.username_ci, usernameCi))
        .limit(1);
      const existing = existingRows[0];
      if (existing && existing.id !== userId) {
        throw new AppException(ErrorCode.AUTH_USERNAME_TAKEN);
      }
      updatePayload.username = username;
      updatePayload.username_ci = usernameCi;
    }
    if (dto.bio !== undefined) updatePayload.bio = dto.bio ?? null;
    if (dto.heightCm !== undefined)
      updatePayload.heightCm = dto.heightCm ?? null;
    if (dto.wilksCategory !== undefined)
      updatePayload.wilksCategory = dto.wilksCategory;
    if (dto.showWorkoutNamesToFriends !== undefined)
      updatePayload.showWorkoutNamesToFriends = dto.showWorkoutNamesToFriends;

    try {
      const [updated] = await this.db.db
        .update(users)
        .set(updatePayload)
        .where(eq(users.id, userId))
        .returning();
      return toProfileResponse(updated);
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new AppException(ErrorCode.AUTH_USERNAME_TAKEN);
      }
      throw err;
    }
  }

  async listWeights(userId: string, query: ListProfileWeightsDto) {
    await this.ensureUser(userId);
    const pagination = normalizePagination(query);
    const where = eq(userWeights.userId, userId);

    const items = await this.db.db
      .select()
      .from(userWeights)
      .where(where)
      .orderBy(desc(userWeights.date))
      .limit(pagination.limit)
      .offset(pagination.offset);
    const totalRows = await this.db.db
      .select({ value: count() })
      .from(userWeights)
      .where(where);

    return {
      items: items.map(toWeightResponse),
      meta: createPaginationMeta(
        pagination.page,
        pagination.limit,
        Number(totalRows[0]?.value ?? 0),
      ),
    };
  }

  async addWeight(userId: string, dto: ProfileWeightDto) {
    await this.ensureUser(userId);
    try {
      const [created] = await this.db.db
        .insert(userWeights)
        .values({
          userId,
          date: dto.date,
          weight: String(dto.weight),
        } as typeof userWeights.$inferInsert)
        .returning();
      return toWeightResponse(created);
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new AppException(ErrorCode.USER_WEIGHT_DATE_ALREADY_EXISTS, 409);
      }
      throw err;
    }
  }

  async updateWeight(userId: string, weightId: string, dto: ProfileWeightDto) {
    await this.ensureWeight(userId, weightId);
    try {
      const [updated] = await this.db.db
        .update(userWeights)
        .set({
          date: dto.date,
          weight: String(dto.weight),
          updatedAt: new Date(),
        } as Partial<UserWeightRecord>)
        .where(
          and(eq(userWeights.id, weightId), eq(userWeights.userId, userId)),
        )
        .returning();
      return toWeightResponse(updated);
    } catch (err: any) {
      if (err?.code === "23505") {
        throw new AppException(ErrorCode.USER_WEIGHT_DATE_ALREADY_EXISTS, 409);
      }
      throw err;
    }
  }

  async removeWeight(userId: string, weightId: string) {
    await this.ensureWeight(userId, weightId);
    await this.db.db
      .delete(userWeights)
      .where(and(eq(userWeights.id, weightId), eq(userWeights.userId, userId)));
  }

  async setAvatar(userId: string, avatarUrl: string) {
    await this.ensureUser(userId);
    const [updated] = await this.db.db
      .update(users)
      .set({
        avatarUrl,
        avatarUpdatedAt: new Date(),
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
        avatarUpdatedAt: null,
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

  private async ensureWeight(userId: string, weightId: string) {
    const rows = await this.db.db
      .select()
      .from(userWeights)
      .where(and(eq(userWeights.id, weightId), eq(userWeights.userId, userId)))
      .limit(1);
    if (!rows[0]) throw new AppException(ErrorCode.USER_WEIGHT_NOT_FOUND, 404);
    return rows[0];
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
    showWorkoutNamesToFriends: user.showWorkoutNamesToFriends,
    heightCm: user.heightCm,
    wilksCategory: user.wilksCategory,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function toWeightResponse(weight: UserWeightRecord) {
  return {
    id: weight.id,
    date: weight.date,
    weight: Number(weight.weight),
    createdAt: weight.createdAt,
    updatedAt: weight.updatedAt,
  };
}
