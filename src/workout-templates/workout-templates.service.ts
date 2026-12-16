import { getWorkoutSource } from "../workouts/workout-source";
import { canReadTemplate } from "./template-access";
import { Injectable } from "@nestjs/common";
import { and, count, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import {
  createPaginationMeta,
  normalizePagination,
} from "../common/pagination/pagination";
import { DatabaseService } from "../database/database.service";
import {
  exercises,
  friendships,
  workoutTemplateShares,
  workoutTemplateExercises,
  workoutTemplates,
} from "../database/schema";
import { TemplateFromWorkoutDto } from "./dto/template-from-workout.dto";
import { CreateWorkoutTemplateDto } from "./dto/create-workout-template.dto";
import { ListWorkoutTemplatesDto } from "./dto/list-workout-templates.dto";
import { UpdateWorkoutTemplateDto } from "./dto/update-workout-template.dto";
import { WorkoutTemplateExerciseDto } from "./dto/workout-template-exercise.dto";

type WorkoutTemplateRecord = typeof workoutTemplates.$inferSelect;
type WorkoutTemplateExerciseRecord = typeof workoutTemplateExercises.$inferSelect;

@Injectable()
export class WorkoutTemplatesService {
  constructor(private readonly db: DatabaseService) {}

  async list(currentUserId: string, query: ListWorkoutTemplatesDto) {
    const pagination = normalizePagination(query);
    const where = this.buildListWhere(currentUserId, query.search);

    const items = await this.db.db
      .select({
        id: workoutTemplates.id,
        name: workoutTemplates.name,
        description: workoutTemplates.description,
        isShared: sql<boolean>`${workoutTemplates.userId} <> ${currentUserId}`,
        exercisesCount: count(workoutTemplateExercises.id),
        createdAt: workoutTemplates.createdAt,
        updatedAt: workoutTemplates.updatedAt,
      })
      .from(workoutTemplates)
      .leftJoin(workoutTemplateExercises, eq(workoutTemplateExercises.templateId, workoutTemplates.id))
      .where(where)
      .groupBy(workoutTemplates.id)
      .orderBy(desc(workoutTemplates.updatedAt), desc(workoutTemplates.createdAt), workoutTemplates.id)
      .limit(pagination.limit)
      .offset(pagination.offset);

    const totalRows = await this.db.db
      .select({ value: count() })
      .from(workoutTemplates)
      .where(where);
    const totalCount = Number(totalRows[0]?.value ?? 0);

    return {
      items,
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  async fromWorkout(currentUserId: string, dto: TemplateFromWorkoutDto) {
    const { blocks } = await getWorkoutSource(
      this.db.db, currentUserId, dto.workoutId, dto.participantId, true,
    );
    const exercises = blocks.map(row => ({ exerciseId: row.exercise_id, setsCount: row.sets_count }));
    return this.create(currentUserId, { name: dto.name, exercises });
  }

  async create(currentUserId: string, dto: CreateWorkoutTemplateDto) {
    const exerciseIds = dto.exercises?.map((item) => item.exerciseId) ?? [];
    await this.ensureExercisesAvailable(exerciseIds);

    const template = await this.db.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(workoutTemplates)
        .values({
          userId: currentUserId,
          name: dto.name.trim(),
          description: normalizeOptionalText(dto.description),
        } as typeof workoutTemplates.$inferInsert)
        .returning();

      if (exerciseIds.length > 0) {
        await tx.insert(workoutTemplateExercises).values(
          exerciseIds.map((exerciseId, index) => ({
            templateId: created.id,
            exerciseId,
            setsCount: dto.exercises[index].setsCount,
            position: index + 1,
          })),
        );
      }

      return created;
    });

    return this.getById(currentUserId, template.id);
  }

  async getById(currentUserId: string, templateId: string) {
    const [template] = await this.db.db.select().from(workoutTemplates)
      .where(and(eq(workoutTemplates.id, templateId), canReadTemplate(currentUserId)));
    if (!template) throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
    return this.buildTemplateResponse(template, template.userId !== currentUserId);
  }

  async listShares(ownerId: string, templateId: string) {
    await this.findOwnedTemplate(ownerId, templateId);
    const result = await this.db.db.execute(sql`
      SELECT u.id, u.username, s.template_id IS NOT NULL AS shared
      FROM friendships f
      JOIN users u ON u.id = CASE WHEN f.sender_id = ${ownerId} THEN f.receiver_id ELSE f.sender_id END
      LEFT JOIN workout_template_shares s ON s.friendship_id = f.id AND s.template_id = ${templateId}
      WHERE f.status = 'ACCEPTED' AND (f.sender_id = ${ownerId} OR f.receiver_id = ${ownerId})
      ORDER BY u.username
    `);
    return getRows(result);
  }

  async setShare(ownerId: string, templateId: string, friendId: string, shared: boolean) {
    await this.db.db.transaction(async (tx) => {
      await this.lockOwnedTemplate(ownerId, templateId, tx);
      const [friendship] = await tx.select({ id: friendships.id }).from(friendships)
        .where(and(
          eq(friendships.status, "ACCEPTED"),
          or(
            and(eq(friendships.senderId, ownerId), eq(friendships.receiverId, friendId)),
            and(eq(friendships.receiverId, ownerId), eq(friendships.senderId, friendId)),
          ),
        )).for("share");
      if (!friendship) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);
      if (shared) {
        await tx.insert(workoutTemplateShares)
          .values({ templateId, friendshipId: friendship.id }).onConflictDoNothing();
      } else {
        await tx.delete(workoutTemplateShares).where(and(
          eq(workoutTemplateShares.templateId, templateId),
          eq(workoutTemplateShares.friendshipId, friendship.id),
        ));
      }
    });
  }

  async update(
    currentUserId: string,
    templateId: string,
    dto: UpdateWorkoutTemplateDto,
  ) {
    await this.findOwnedTemplate(currentUserId, templateId);

    const updatePayload: Partial<WorkoutTemplateRecord> = {
      updatedAt: new Date(),
    };
    if (dto.name !== undefined) updatePayload.name = dto.name.trim();
    if (dto.description !== undefined) {
      updatePayload.description = normalizeOptionalText(dto.description);
    }

    const [updated] = await this.db.db
      .update(workoutTemplates)
      .set(updatePayload)
      .where(eq(workoutTemplates.id, templateId))
      .returning();
    return this.buildTemplateResponse(updated);
  }

  async remove(currentUserId: string, templateId: string) {
    await this.findOwnedTemplate(currentUserId, templateId);
    await this.db.db
      .delete(workoutTemplates)
      .where(eq(workoutTemplates.id, templateId));
  }

  async addExercise(
    currentUserId: string,
    templateId: string,
    exerciseId: string,
  ) {
    const [createdExercise] = await this.addExercises(currentUserId, templateId, [
      { exerciseId },
    ]);
    return createdExercise;
  }

  async addExercises(
    currentUserId: string,
    templateId: string,
    dto: WorkoutTemplateExerciseDto[],
  ) {
    const exerciseIds = dto.map((item) => item.exerciseId);
    if (exerciseIds.length === 0) return [];
    await this.ensureExercisesAvailable(exerciseIds);

    let createdExercises: WorkoutTemplateExerciseRecord[] | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        createdExercises = await this.db.db.transaction(async (tx) => {
          await this.lockOwnedTemplate(currentUserId, templateId, tx);
          const maxResult = await tx.execute(sql`
            SELECT COALESCE(MAX(position), 0)::int AS max_position
            FROM workout_template_exercises
            WHERE template_id = ${templateId}
          `);
          const startPosition = Number(getRows(maxResult)[0]?.max_position ?? 0) + 1;
          const created = await tx
            .insert(workoutTemplateExercises)
            .values(
              exerciseIds.map((exerciseId, index) => ({
                templateId,
                exerciseId,
                setsCount: dto[index].setsCount,
                position: startPosition + index,
              })) as (typeof workoutTemplateExercises.$inferInsert)[],
            )
            .returning();
          await this.touchTemplate(templateId, tx);
          return created;
        });
        break;
      } catch (err: any) {
        if (err?.code !== "23505" || attempt === 2) throw err;
      }
    }

    if (!createdExercises) throw new AppException(ErrorCode.FRIENDSHIP_CONFLICT, 409);
    return Promise.all(
      createdExercises.map((item) => this.getTemplateExerciseResponse(templateId, item.id)),
    );
  }

  async updateExercise(
    currentUserId: string,
    templateId: string,
    templateExerciseId: string,
    exerciseId?: string,
    setsCount?: number,
  ) {
    if (exerciseId) await this.ensureExercisesAvailable([exerciseId]);
    await this.findOwnedTemplate(currentUserId, templateId);
    await this.ensureTemplateExercise(templateId, templateExerciseId);

    const [updated] = await this.db.db
      .update(workoutTemplateExercises)
      .set({
        exerciseId,
        setsCount,
        updatedAt: new Date(),
      } as Partial<WorkoutTemplateExerciseRecord>)
      .where(eq(workoutTemplateExercises.id, templateExerciseId))
      .returning();
    await this.touchTemplate(templateId);
    return this.getTemplateExerciseResponse(templateId, updated.id);
  }

  async removeExercise(
    currentUserId: string,
    templateId: string,
    templateExerciseIdOrExerciseId: string,
  ) {
    await this.db.db.transaction(async (tx) => {
      await this.lockOwnedTemplate(currentUserId, templateId, tx);
      const item = await this.findTemplateExerciseForRemoval(
        templateId,
        templateExerciseIdOrExerciseId,
        tx,
      );

      await tx
        .delete(workoutTemplateExercises)
        .where(eq(workoutTemplateExercises.id, item.id));
      await this.reorderAfterDelete(templateId, item.position, tx);
      await this.touchTemplate(templateId, tx);
    });
  }

  async moveExercise(
    currentUserId: string,
    templateId: string,
    templateExerciseIdOrExerciseId: string,
    position: number,
  ) {
    let items: WorkoutTemplateExerciseRecord[] = [];
    await this.db.db.transaction(async (tx) => {
      await this.lockOwnedTemplate(currentUserId, templateId, tx);
      const itemRows = await tx
        .select()
        .from(workoutTemplateExercises)
        .where(eq(workoutTemplateExercises.templateId, templateId))
        .orderBy(workoutTemplateExercises.position);
      const currentItem = itemRows.find(
        (item) =>
          item.id === templateExerciseIdOrExerciseId ||
          item.exerciseId === templateExerciseIdOrExerciseId,
      );
      if (!currentItem) {
        throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_FOUND, 404);
      }
      if (position > itemRows.length) {
        throw new AppException(ErrorCode.WORKOUT_TEMPLATE_POSITION_INVALID, 400);
      }

      const reordered = [...itemRows];
      const [moved] = reordered.splice(currentItem.position - 1, 1);
      reordered.splice(position - 1, 0, moved);

      await tx.execute(sql`
        UPDATE workout_template_exercises
        SET position = position + 10000
        WHERE template_id = ${templateId}
      `);

      for (const [index, item] of reordered.entries()) {
        await tx
          .update(workoutTemplateExercises)
          .set({
            position: index + 1,
            updatedAt: new Date(),
          } as Partial<WorkoutTemplateExerciseRecord>)
          .where(eq(workoutTemplateExercises.id, item.id));
      }

      await this.touchTemplate(templateId, tx);
      items = await tx
        .select()
        .from(workoutTemplateExercises)
        .where(eq(workoutTemplateExercises.templateId, templateId))
        .orderBy(workoutTemplateExercises.position);
    });

    return Promise.all(
      items.map((item) => this.getTemplateExerciseResponse(templateId, item.id)),
    );
  }

  private buildListWhere(currentUserId: string, search?: string) {
    const conditions = [canReadTemplate(currentUserId)];
    const normalizedSearch = search?.trim();
    if (normalizedSearch) {
      const pattern = `%${normalizedSearch}%`;
      conditions.push(
        or(
          ilike(workoutTemplates.name, pattern),
          ilike(workoutTemplates.description, pattern),
        ) as any,
      );
    }
    return and(...conditions);
  }

  private async ensureExercisesAvailable(exerciseIds: string[]) {
    const uniqueExerciseIds = Array.from(new Set(exerciseIds));
    if (uniqueExerciseIds.length === 0) return;
    const rows = await this.db.db
      .select()
      .from(exercises)
      .where(inArray(exercises.id, uniqueExerciseIds));
    if (rows.length !== uniqueExerciseIds.length) {
      throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    }
    if (rows.some((exercise) => exercise.isRemoved)) {
      throw new AppException(
        ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_AVAILABLE,
        400,
      );
    }
  }

  private async findOwnedTemplate(currentUserId: string, templateId: string, db: any = this.db.db) {
    const rows = await db
      .select()
      .from(workoutTemplates)
      .where(
        and(
          eq(workoutTemplates.id, templateId),
          eq(workoutTemplates.userId, currentUserId),
        ),
      )
      .limit(1);
    const template = rows[0] as WorkoutTemplateRecord | undefined;
    if (!template) throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
    return template;
  }

  private async lockOwnedTemplate(currentUserId: string, templateId: string, db: any) {
    const result = await db.execute(sql`
      SELECT id
      FROM workout_templates
      WHERE id = ${templateId}
      AND user_id = ${currentUserId}
      FOR UPDATE
    `);
    if (!getRows(result)[0]) {
      throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
    }
  }

  private async ensureTemplateExercise(
    templateId: string,
    templateExerciseId: string,
    db: any = this.db.db,
  ) {
    const rows = await db
      .select()
      .from(workoutTemplateExercises)
      .where(
        and(
          eq(workoutTemplateExercises.id, templateExerciseId),
          eq(workoutTemplateExercises.templateId, templateId),
        ),
      )
      .limit(1);
    const item = rows[0] as WorkoutTemplateExerciseRecord | undefined;
    if (!item) {
      throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_FOUND, 404);
    }
    return item;
  }

  private async findTemplateExerciseForRemoval(
    templateId: string,
    templateExerciseIdOrExerciseId: string,
    db: any = this.db.db,
  ) {
    const rows = await db
      .select()
      .from(workoutTemplateExercises)
      .where(
        and(
          eq(workoutTemplateExercises.templateId, templateId),
          or(
            eq(workoutTemplateExercises.id, templateExerciseIdOrExerciseId),
            eq(workoutTemplateExercises.exerciseId, templateExerciseIdOrExerciseId),
          ) as any,
        ),
      )
      .orderBy(workoutTemplateExercises.position)
      .limit(1);
    const item = rows[0] as WorkoutTemplateExerciseRecord | undefined;
    if (!item) {
      throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_FOUND, 404);
    }
    return item;
  }

  private async reorderAfterDelete(templateId: string, deletedPosition: number, db: any) {
    await db.execute(sql`
      UPDATE workout_template_exercises
      SET position = position + 10000
      WHERE template_id = ${templateId}
      AND position > ${deletedPosition}
    `);
    await db.execute(sql`
      UPDATE workout_template_exercises
      SET position = position - 10001,
          updated_at = CURRENT_TIMESTAMP
      WHERE template_id = ${templateId}
      AND position > 10000
    `);
  }

  private async touchTemplate(templateId: string, db: any = this.db.db) {
    await db
      .update(workoutTemplates)
      .set({ updatedAt: new Date() } as Partial<WorkoutTemplateRecord>)
      .where(eq(workoutTemplates.id, templateId));
  }

  private async buildTemplateResponse(template: WorkoutTemplateRecord, isShared = false) {
    const result = await this.db.db.execute(sql`
      SELECT
        wte.id,
        wte.position,
        wte.sets_count,
        wte.created_at,
        wte.updated_at,
        e.id AS exercise_id,
        e.name_pl,
        e.name_en,
        e.body_part,
        e.is_bodyweight,
        e.is_cardio,
        e.allow_weight_increment
      FROM workout_template_exercises wte
      JOIN exercises e ON e.id = wte.exercise_id
      WHERE wte.template_id = ${template.id}
      ORDER BY wte.position ASC
    `);

    return {
      id: template.id,
      isShared,
      name: template.name,
      description: template.description,
      exercises: getRows(result).map(toTemplateExerciseResponse),
      createdAt: template.createdAt,
      updatedAt: template.updatedAt,
    };
  }

  private async getTemplateExerciseResponse(
    templateId: string,
    templateExerciseId: string,
  ) {
    const result = await this.db.db.execute(sql`
      SELECT
        wte.id,
        wte.position,
        wte.sets_count,
        wte.created_at,
        wte.updated_at,
        e.id AS exercise_id,
        e.name_pl,
        e.name_en,
        e.body_part,
        e.is_bodyweight,
        e.is_cardio,
        e.allow_weight_increment
      FROM workout_template_exercises wte
      JOIN exercises e ON e.id = wte.exercise_id
      WHERE wte.template_id = ${templateId}
      AND wte.id = ${templateExerciseId}
      LIMIT 1
    `);
    const row = getRows(result)[0];
    if (!row) {
      throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_FOUND, 404);
    }
    return toTemplateExerciseResponse(row);
  }
}

function getRows(result: any): any[] {
  return Array.isArray(result) ? result : result.rows ?? [];
}

function normalizeOptionalText(value?: string | null) {
  if (value === undefined || value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toTemplateExerciseResponse(row: any) {
  return {
    id: row.id,
    position: row.position,
    setsCount: row.sets_count,
    exercise: {
      id: row.exercise_id,
      namePl: row.name_pl,
      nameEn: row.name_en,
      bodyPart: row.body_part,
      isBodyweight: row.is_bodyweight,
      isCardio: row.is_cardio,
      allowWeightIncrement: row.allow_weight_increment,
    },
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
