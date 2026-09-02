import { Injectable } from "@nestjs/common";
import { and, asc, count, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import { exercises } from "../database/schema";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import {
  createPaginationMeta,
  normalizePagination,
  PaginationMeta,
} from "../common/pagination/pagination";
import { BodyPart, isBodyPart } from "./body-part";
import { AdminListExercisesDto, ListExercisesDto } from "./dto/list-exercises.dto";
import { CreateExerciseDto } from "./dto/create-exercise.dto";
import { UpdateExerciseDto } from "./dto/update-exercise.dto";

export type ExerciseRecord = typeof exercises.$inferSelect;

export type ListExercisesResult = {
  items: ExerciseRecord[];
  meta: PaginationMeta;
};

@Injectable()
export class ExercisesService {
  constructor(private readonly db: DatabaseService) {}

  async listForUser(query: ListExercisesDto): Promise<ListExercisesResult> {
    return this.list(query, false);
  }

  async listForAdmin(
    query: AdminListExercisesDto,
  ): Promise<ListExercisesResult> {
    return this.list(query, Boolean(query.includeRemoved));
  }

  async findForUser(id: string) {
    const exercise = await this.findById(id);
    if (!exercise || exercise.isRemoved) {
      throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    }
    return exercise;
  }

  async findForAdmin(id: string) {
    const exercise = await this.findById(id);
    if (!exercise) throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    return exercise;
  }

  async create(dto: CreateExerciseDto) {
    const [created] = await this.db.db
      .insert(exercises)
      .values({
        namePl: dto.namePl,
        nameEn: dto.nameEn,
        descriptionPl: dto.descriptionPl ?? null,
        descriptionEn: dto.descriptionEn ?? null,
        bodyPart: dto.bodyPart,
        isBodyweight: dto.isBodyweight ?? false,
        isCardio: dto.isCardio ?? false,
      } as typeof exercises.$inferInsert)
      .returning();
    return created;
  }

  async update(id: string, dto: UpdateExerciseDto) {
    await this.findForAdmin(id);
    const [updated] = await this.db.db
      .update(exercises)
      .set({
        ...dto,
        updatedAt: new Date(),
      } as Partial<ExerciseRecord>)
      .where(eq(exercises.id, id))
      .returning();
    return updated;
  }

  async remove(id: string) {
    const exercise = await this.findForAdmin(id);
    if (exercise.isRemoved) {
      throw new AppException(ErrorCode.EXERCISE_ALREADY_REMOVED, 400);
    }

    await this.db.db
      .update(exercises)
      .set({
        isRemoved: true,
        removedAt: new Date(),
        updatedAt: new Date(),
      } as Partial<ExerciseRecord>)
      .where(eq(exercises.id, id))
      .execute();
  }

  async restore(id: string) {
    const exercise = await this.findForAdmin(id);
    if (!exercise.isRemoved) {
      throw new AppException(ErrorCode.EXERCISE_NOT_REMOVED, 400);
    }

    const [restored] = await this.db.db
      .update(exercises)
      .set({
        isRemoved: false,
        removedAt: null,
        updatedAt: new Date(),
      } as Partial<ExerciseRecord>)
      .where(eq(exercises.id, id))
      .returning();
    return restored;
  }

  private async list(query: ListExercisesDto, includeRemoved: boolean) {
    const pagination = normalizePagination(query);
    const where = this.buildFilters(query, includeRemoved);

    const items = await this.db.db
      .select()
      .from(exercises)
      .where(where)
      .orderBy(asc(exercises.nameEn))
      .limit(pagination.limit)
      .offset(pagination.offset);

    const totalRows = await this.db.db
      .select({ value: count() })
      .from(exercises)
      .where(where);
    const totalCount = Number(totalRows[0]?.value ?? 0);

    return {
      items,
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  private async findById(id: string) {
    const rows = await this.db.db
      .select()
      .from(exercises)
      .where(eq(exercises.id, id))
      .limit(1);
    return rows[0];
  }

  private buildFilters(query: ListExercisesDto, includeRemoved: boolean) {
    const conditions = [];

    if (!includeRemoved) {
      conditions.push(eq(exercises.isRemoved, false));
    }

    const search = query.search?.trim();
    if (search) {
      const pattern = `%${search}%`;
      conditions.push(
        or(ilike(exercises.namePl, pattern), ilike(exercises.nameEn, pattern)),
      );
    }

    const bodyParts = this.parseBodyParts(query.bodyParts);
    if (bodyParts.length > 0) {
      conditions.push(inArray(exercises.bodyPart, bodyParts));
    }

    if (query.isBodyweight !== undefined) {
      conditions.push(eq(exercises.isBodyweight, query.isBodyweight));
    }

    if (query.isCardio !== undefined) {
      conditions.push(eq(exercises.isCardio, query.isCardio));
    }

    return conditions.length > 0 ? and(...conditions) : sql`true`;
  }

  private parseBodyParts(value?: string): BodyPart[] {
    if (!value) return [];

    const parsed = value
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);

    if (parsed.some((part) => !isBodyPart(part))) {
      throw new AppException(ErrorCode.EXERCISE_INVALID_BODY_PART, 400);
    }

    return parsed as BodyPart[];
  }
}
