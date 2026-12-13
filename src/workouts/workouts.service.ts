import { Injectable } from "@nestjs/common";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { DatabaseService } from "../database/database.service";
import {
  exercises,
  friendships,
  users,
  workoutBlockExercises,
  workoutBlocks,
  workoutExerciseSets,
  workoutParticipants,
  workoutTemplateExercises,
  workoutTemplates,
  workouts,
} from "../database/schema";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import {
  createPaginationMeta,
  normalizePagination,
  PaginationMeta,
} from "../common/pagination/pagination";
import { FriendshipStatus } from "../friends/friendship-status";
import {
  CreateWorkoutDto,
  MAX_WORKOUT_PARTICIPANTS,
} from "./dto/create-workout.dto";
import { ListWorkoutsDto } from "./dto/list-workouts.dto";
import { WorkoutSetDto } from "./dto/workout-set.dto";
import { WorkoutStatus } from "./workout-status";

type WorkoutRecord = typeof workouts.$inferSelect;
type WorkoutBlockRecord = typeof workoutBlocks.$inferSelect;
type WorkoutExerciseRecord = typeof exercises.$inferSelect;
type WorkoutSetRecord = typeof workoutExerciseSets.$inferSelect;
type WorkoutTransaction = Parameters<
  Parameters<DatabaseService["db"]["transaction"]>[0]
>[0];

@Injectable()
export class WorkoutsService {
  constructor(private readonly db: DatabaseService) {}

  async create(currentUserId: string, dto: CreateWorkoutDto) {
    const participantIds = dto.participants ?? [];
    await this.validateCreateParticipants(currentUserId, participantIds);
    const templateId =
      typeof dto.templateId === "string" && dto.templateId.trim().length > 0
        ? dto.templateId
        : undefined;
    const templateExercises = templateId
      ? await this.getOwnedTemplateExercises(currentUserId, templateId)
      : [];

    const finalParticipantIds = [currentUserId, ...participantIds];
    const workout = await this.db.db.transaction(async (tx) => {
      await this.lockActiveWorkoutParticipants(finalParticipantIds, tx);
      await this.ensureNoActiveWorkout(finalParticipantIds, tx);

      const [created] = await tx
        .insert(workouts)
        .values({
          name: dto.name.trim(),
          createdBy: currentUserId,
          status: WorkoutStatus.ACTIVE,
          startedAt: new Date(),
        } as typeof workouts.$inferInsert)
        .returning();

      await tx.insert(workoutParticipants).values(
        finalParticipantIds.map((userId) => ({
          workoutId: created.id,
          userId,
        })),
      );

      for (const [index, templateExercise] of templateExercises.entries()) {
        const [block] = await tx
          .insert(workoutBlocks)
          .values({
            workoutId: created.id,
            position: index + 1,
          } as typeof workoutBlocks.$inferInsert)
          .returning();

        await tx.insert(workoutBlockExercises).values(
          finalParticipantIds.map((userId) => ({
            blockId: block.id,
            userId,
            exerciseId: templateExercise.exerciseId,
          })),
        );
      }

      return created;
    });

    return this.getById(currentUserId, workout.id);
  }

  async list(currentUserId: string, query: ListWorkoutsDto) {
    const pagination = normalizePagination(query);
    const statusFilter = query.status
      ? sql`AND w.status = ${query.status}`
      : sql``;

    const result = await this.db.db.execute(sql`
      SELECT
        w.id,
        w.name,
        w.status,
        w.started_at,
        w.completed_at,
        COALESCE(COUNT(DISTINCT wb.id), 0)::int AS blocks_count
      FROM workouts w
      JOIN workout_participants current_wp
        ON current_wp.workout_id = w.id
        AND current_wp.user_id = ${currentUserId}
      LEFT JOIN workout_blocks wb ON wb.workout_id = w.id
      WHERE w.status <> ${WorkoutStatus.REMOVED}
      ${statusFilter}
      GROUP BY w.id
      ORDER BY w.started_at DESC NULLS LAST
      LIMIT ${pagination.limit}
      OFFSET ${pagination.offset}
    `);

    const totalResult = await this.db.db.execute(sql`
      SELECT COUNT(*)::int AS total_count
      FROM workouts w
      JOIN workout_participants current_wp
        ON current_wp.workout_id = w.id
        AND current_wp.user_id = ${currentUserId}
      WHERE w.status <> ${WorkoutStatus.REMOVED}
      ${statusFilter}
    `);

    const items = await Promise.all(
      getRows(result).map(async (row) => ({
        id: row.id,
        name: row.name,
        status: row.status,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        participants: await this.getParticipants(row.id),
        blocksCount: Number(row.blocks_count ?? 0),
      })),
    );
    const totalCount = Number(getRows(totalResult)[0]?.total_count ?? 0);

    return {
      items,
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  async getById(currentUserId: string, workoutId: string) {
    const workout = await this.findWorkout(workoutId);
    if (!workout || workout.status === WorkoutStatus.REMOVED) {
      throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    }
    await this.ensureParticipant(currentUserId, workoutId);

    return this.buildWorkoutResponse(workout);
  }

  async getSnapshot(workoutId: string) {
    const workout = await this.findWorkout(workoutId);
    if (!workout || workout.status === WorkoutStatus.REMOVED) return null;
    return this.buildWorkoutResponse(workout);
  }

  async getActive(currentUserId: string) {
    const rows = await this.db.db
      .select({ id: workouts.id })
      .from(workouts)
      .innerJoin(
        workoutParticipants,
        eq(workoutParticipants.workoutId, workouts.id),
      )
      .where(
        and(
          eq(workoutParticipants.userId, currentUserId),
          eq(workouts.status, WorkoutStatus.ACTIVE),
        ),
      )
      .orderBy(sql`${workouts.startedAt} DESC NULLS LAST`)
      .limit(1);
    const workoutId = rows[0]?.id;
    if (!workoutId) throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    return this.getById(currentUserId, workoutId);
  }

  async addExerciseBlock(
    currentUserId: string,
    workoutId: string,
    exerciseId: string,
    setsCount: number,
  ) {
    await this.ensureExerciseAvailable(exerciseId);

    let createdBlock: WorkoutBlockRecord | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        createdBlock = await this.db.db.transaction(async (tx) => {
          await tx.execute(
            sql`SELECT id FROM workouts WHERE id = ${workoutId} FOR UPDATE`,
          );

          const workout = await this.findWorkout(workoutId, tx);
          if (!workout || workout.status === WorkoutStatus.REMOVED) {
            throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
          }
          if (workout.status !== WorkoutStatus.ACTIVE) {
            throw new AppException(ErrorCode.WORKOUT_NOT_ACTIVE, 400);
          }

          await this.ensureParticipant(currentUserId, workoutId, tx);
          const participants = await this.getParticipantRows(workoutId, tx);
          const maxResult = await tx.execute(sql`
            SELECT COALESCE(MAX(position), 0)::int AS max_position
            FROM workout_blocks
            WHERE workout_id = ${workoutId}
          `);
          const nextPosition =
            Number(getRows(maxResult)[0]?.max_position ?? 0) + 1;

          const [block] = await tx
            .insert(workoutBlocks)
            .values({
              workoutId,
              position: nextPosition,
            } as typeof workoutBlocks.$inferInsert)
            .returning();

          const assignments = await tx
            .insert(workoutBlockExercises)
            .values(
              participants.map((participant) => ({
                blockId: block.id,
                userId: participant.userId,
                exerciseId,
              })),
            )
            .returning({ id: workoutBlockExercises.id });

          await tx.insert(workoutExerciseSets).values(
            assignments.flatMap(({ id }) =>
              Array.from({ length: setsCount }, (_, index) => ({
                workoutBlockExerciseId: id,
                position: index + 1,
              })),
            ),
          );

          return block;
        });
        break;
      } catch (err: any) {
        if (err?.code !== "23505" || attempt === 2) throw err;
      }
    }

    if (!createdBlock)
      throw new AppException(ErrorCode.FRIENDSHIP_CONFLICT, 409);
    return this.getBlockResponse(workoutId, createdBlock.id);
  }

  async changeOwnBlockExercise(
    currentUserId: string,
    workoutId: string,
    blockId: string,
    exerciseId: string,
  ) {
    await this.ensureExerciseAvailable(exerciseId);
    await this.db.db.transaction(async (tx) => {
      const assignment = await this.getOwnAssignmentContext(
        currentUserId,
        workoutId,
        blockId,
        tx,
      );
      const [recordedSet] = await tx
        .select({ id: workoutExerciseSets.id })
        .from(workoutExerciseSets)
        .where(
          and(
            eq(
              workoutExerciseSets.workoutBlockExerciseId,
              assignment.assignmentId,
            ),
            sql`num_nonnulls(${workoutExerciseSets.reps}, ${workoutExerciseSets.weight}, ${workoutExerciseSets.durationSeconds}) > 0`,
          ),
        )
        .limit(1);
      if (recordedSet) {
        throw new AppException(ErrorCode.WORKOUT_EXERCISE_HAS_SETS, 400);
      }

      await tx
        .update(workoutBlockExercises)
        .set({ exerciseId, updatedAt: new Date() } as Partial<
          typeof workoutBlockExercises.$inferSelect
        >)
        .where(eq(workoutBlockExercises.id, assignment.assignmentId));
    });

    return this.getBlockResponse(workoutId, blockId);
  }

  async removeBlock(currentUserId: string, workoutId: string, blockId: string) {
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM workouts WHERE id = ${workoutId} FOR UPDATE`,
      );

      const workout = await this.findWorkout(workoutId, tx);
      if (!workout || workout.status === WorkoutStatus.REMOVED) {
        throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
      }
      if (workout.status !== WorkoutStatus.ACTIVE) {
        throw new AppException(ErrorCode.WORKOUT_NOT_ACTIVE, 400);
      }

      await this.ensureParticipant(currentUserId, workoutId, tx);
      const blockRows = await tx
        .select()
        .from(workoutBlocks)
        .where(
          and(
            eq(workoutBlocks.id, blockId),
            eq(workoutBlocks.workoutId, workoutId),
          ),
        )
        .limit(1);
      const block = blockRows[0];
      if (!block)
        throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);

      await tx.delete(workoutBlocks).where(eq(workoutBlocks.id, blockId));
      await tx.execute(sql`
        UPDATE workout_blocks
        SET position = position - 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE workout_id = ${workoutId}
        AND position > ${block.position}
      `);
    });
  }

  async moveBlock(
    currentUserId: string,
    workoutId: string,
    blockId: string,
    position: number,
  ) {
    let blocks: WorkoutBlockRecord[] = [];
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM workouts WHERE id = ${workoutId} FOR UPDATE`,
      );

      const workout = await this.findWorkout(workoutId, tx);
      if (!workout || workout.status === WorkoutStatus.REMOVED) {
        throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
      }
      if (workout.status !== WorkoutStatus.ACTIVE) {
        throw new AppException(ErrorCode.WORKOUT_NOT_ACTIVE, 400);
      }

      await this.ensureParticipant(currentUserId, workoutId, tx);
      const blockRows = await tx
        .select()
        .from(workoutBlocks)
        .where(eq(workoutBlocks.workoutId, workoutId))
        .orderBy(workoutBlocks.position);
      const currentBlock = blockRows.find((block) => block.id === blockId);
      if (!currentBlock) {
        throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
      }
      if (position > blockRows.length) {
        throw new AppException(ErrorCode.WORKOUT_BLOCK_POSITION_INVALID, 400);
      }

      const reordered = [...blockRows];
      const [moved] = reordered.splice(currentBlock.position - 1, 1);
      reordered.splice(position - 1, 0, moved);

      await tx.execute(sql`
        UPDATE workout_blocks
        SET position = position + 10000
        WHERE workout_id = ${workoutId}
      `);

      for (const [index, block] of reordered.entries()) {
        await tx
          .update(workoutBlocks)
          .set({
            position: index + 1,
            updatedAt: new Date(),
          } as Partial<WorkoutBlockRecord>)
          .where(eq(workoutBlocks.id, block.id));
      }

      blocks = await tx
        .select()
        .from(workoutBlocks)
        .where(eq(workoutBlocks.workoutId, workoutId))
        .orderBy(workoutBlocks.position);
    });

    return Promise.all(
      blocks.map((block) => this.getBlockResponse(workoutId, block.id)),
    );
  }

  async getBlock(currentUserId: string, workoutId: string, blockId: string) {
    const workout = await this.findWorkout(workoutId);
    if (!workout || workout.status === WorkoutStatus.REMOVED) {
      throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    }
    await this.ensureParticipant(currentUserId, workoutId);
    return this.getBlockResponse(workoutId, blockId);
  }

  async addSet(
    currentUserId: string,
    workoutId: string,
    blockId: string,
    dto: WorkoutSetDto,
  ) {
    let createdSet: WorkoutSetRecord | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        createdSet = await this.db.db.transaction(async (tx) => {
          const assignment = await this.getOwnAssignmentContext(
            currentUserId,
            workoutId,
            blockId,
            tx,
          );
          const values = this.validateSetPayload(
            dto,
            assignment.exercise,
            false,
          );

          const maxResult = await tx.execute(sql`
            SELECT COALESCE(MAX(position), 0)::int AS max_position
            FROM workout_exercise_sets
            WHERE workout_block_exercise_id = ${assignment.assignmentId}
          `);
          const position = Number(getRows(maxResult)[0]?.max_position ?? 0) + 1;
          const [created] = await tx
            .insert(workoutExerciseSets)
            .values({
              workoutBlockExerciseId: assignment.assignmentId,
              position,
              ...values,
              isWarming: dto.isWarming ?? false,
            } as any)
            .returning();
          return created;
        });
        break;
      } catch (err: any) {
        if (err?.code !== "23505" || attempt === 2) throw err;
      }
    }

    if (!createdSet) throw new AppException(ErrorCode.FRIENDSHIP_CONFLICT, 409);
    return toSetResponse(createdSet);
  }

  async updateSet(
    currentUserId: string,
    workoutId: string,
    blockId: string,
    setId: string,
    dto: WorkoutSetDto,
  ) {
    return this.db.db.transaction(async (tx) => {
      const assignment = await this.getOwnAssignmentContext(
        currentUserId,
        workoutId,
        blockId,
        tx,
      );
      const existing = await this.getSetForAssignment(
        assignment.assignmentId,
        setId,
        tx,
      );
      if (!existing) {
        await this.ensureSetNotOwnedByAnotherParticipant(blockId, setId, tx);
        throw new AppException(ErrorCode.WORKOUT_SET_NOT_FOUND, 404);
      }

      const values = this.validateSetPayload(
        {
          reps: dto.reps ?? existing.reps ?? undefined,
          weight: dto.weight ?? numericToNumber(existing.weight),
          durationSeconds:
            dto.durationSeconds ?? existing.durationSeconds ?? undefined,
        },
        assignment.exercise,
        true,
      );

      const [updated] = await tx
        .update(workoutExerciseSets)
        .set({
          ...values,
          isWarming: dto.isWarming ?? existing.isWarming,
          updatedAt: new Date(),
        } as Partial<WorkoutSetRecord>)
        .where(eq(workoutExerciseSets.id, setId))
        .returning();
      return toSetResponse(updated);
    });
  }

  async deleteSet(
    currentUserId: string,
    workoutId: string,
    blockId: string,
    setId: string,
  ) {
    const assignment = await this.getOwnAssignmentContext(
      currentUserId,
      workoutId,
      blockId,
    );

    let remainingSets: WorkoutSetRecord[] = [];
    await this.db.db.transaction(async (tx) => {
      await tx.execute(sql`
        SELECT id
        FROM workout_block_exercises
        WHERE id = ${assignment.assignmentId}
        FOR UPDATE
      `);
      const existing = await this.getSetForAssignment(
        assignment.assignmentId,
        setId,
        tx,
      );
      if (!existing) {
        await this.ensureSetNotOwnedByAnotherParticipant(blockId, setId, tx);
        throw new AppException(ErrorCode.WORKOUT_SET_NOT_FOUND, 404);
      }

      await tx
        .delete(workoutExerciseSets)
        .where(eq(workoutExerciseSets.id, setId));
      await tx.execute(sql`
        UPDATE workout_exercise_sets
        SET position = position + 10000
        WHERE workout_block_exercise_id = ${assignment.assignmentId}
        AND position > ${existing.position}
      `);
      await tx.execute(sql`
        UPDATE workout_exercise_sets
        SET position = position - 10001,
            updated_at = CURRENT_TIMESTAMP
        WHERE workout_block_exercise_id = ${assignment.assignmentId}
        AND position > 10000
      `);
      remainingSets = await tx
        .select()
        .from(workoutExerciseSets)
        .where(
          eq(
            workoutExerciseSets.workoutBlockExerciseId,
            assignment.assignmentId,
          ),
        )
        .orderBy(workoutExerciseSets.position);
    });

    return remainingSets.map((set) => toSetResponse(set));
  }

  async leave(currentUserId: string, workoutId: string) {
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM workouts WHERE id = ${workoutId} FOR UPDATE`,
      );

      const workout = await this.findWorkout(workoutId, tx);
      if (!workout || workout.status === WorkoutStatus.REMOVED) {
        throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
      }
      if (workout.status !== WorkoutStatus.ACTIVE) {
        throw new AppException(ErrorCode.WORKOUT_NOT_ACTIVE, 400);
      }

      await this.ensureParticipant(currentUserId, workoutId, tx);
      await tx.execute(sql`
        DELETE FROM workout_block_exercises wbe
        USING workout_blocks wb
        WHERE wbe.block_id = wb.id
        AND wb.workout_id = ${workoutId}
        AND wbe.user_id = ${currentUserId}
      `);
      await tx
        .delete(workoutParticipants)
        .where(
          and(
            eq(workoutParticipants.workoutId, workoutId),
            eq(workoutParticipants.userId, currentUserId),
          ),
        );

      const remaining = await tx
        .select()
        .from(workoutParticipants)
        .where(eq(workoutParticipants.workoutId, workoutId))
        .limit(1);
      if (!remaining[0]) {
        await tx.delete(workouts).where(eq(workouts.id, workoutId));
      }
    });
  }

  async discard(currentUserId: string, workoutId: string) {
    await this.db.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM workouts WHERE id = ${workoutId} FOR UPDATE`,
      );

      const workout = await this.findWorkout(workoutId, tx);
      if (!workout || workout.status === WorkoutStatus.REMOVED) {
        throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
      }
      if (workout.createdBy !== currentUserId) {
        throw new AppException(ErrorCode.WORKOUT_NOT_CREATOR, 403);
      }
      if (workout.status !== WorkoutStatus.ACTIVE) {
        throw new AppException(ErrorCode.WORKOUT_NOT_ACTIVE, 400);
      }

      await tx.delete(workouts).where(eq(workouts.id, workoutId));
    });
  }

  async complete(currentUserId: string, workoutId: string) {
    const workout = await this.findWorkout(workoutId);
    if (!workout || workout.status === WorkoutStatus.REMOVED) {
      throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    }
    await this.ensureParticipant(currentUserId, workoutId);
    if (workout.status === WorkoutStatus.COMPLETED) {
      throw new AppException(ErrorCode.WORKOUT_ALREADY_COMPLETED, 400);
    }

    const completedAt = new Date();
    const [updated] = await this.db.db
      .update(workouts)
      .set({
        status: WorkoutStatus.COMPLETED,
        completedAt,
        updatedAt: completedAt,
      } as Partial<WorkoutRecord>)
      .where(eq(workouts.id, workoutId))
      .returning();

    return updated;
  }

  async remove(currentUserId: string, workoutId: string) {
    const workout = await this.findWorkout(workoutId);
    if (!workout || workout.status === WorkoutStatus.REMOVED) {
      throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    }
    if (workout.createdBy !== currentUserId) {
      throw new AppException(ErrorCode.WORKOUT_NOT_CREATOR, 403);
    }

    await this.db.db
      .update(workouts)
      .set({
        status: WorkoutStatus.REMOVED,
        updatedAt: new Date(),
      } as Partial<WorkoutRecord>)
      .where(eq(workouts.id, workoutId));
  }

  async isParticipant(userId: string, workoutId: string) {
    const rows = await this.getParticipantRows(workoutId);
    return rows.some((row) => row.userId === userId);
  }

  private async validateCreateParticipants(
    currentUserId: string,
    participantIds: string[],
  ) {
    if (participantIds.includes(currentUserId)) {
      throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_INVALID, 400);
    }

    const unique = new Set(participantIds);
    if (unique.size !== participantIds.length) {
      throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_DUPLICATE, 400);
    }

    if (participantIds.length + 1 > MAX_WORKOUT_PARTICIPANTS) {
      throw new AppException(ErrorCode.WORKOUT_TOO_MANY_PARTICIPANTS, 400);
    }

    if (participantIds.length === 0) return;

    const foundUsers = await this.db.db
      .select({ id: users.id })
      .from(users)
      .where(inArray(users.id, participantIds));
    if (foundUsers.length !== participantIds.length) {
      throw new AppException(ErrorCode.USER_NOT_FOUND, 404);
    }

    const accepted = await this.db.db
      .select()
      .from(friendships)
      .where(
        and(
          eq(friendships.status, FriendshipStatus.ACCEPTED),
          or(
            and(
              eq(friendships.senderId, currentUserId),
              inArray(friendships.receiverId, participantIds),
            ),
            and(
              eq(friendships.receiverId, currentUserId),
              inArray(friendships.senderId, participantIds),
            ),
          ),
        ),
      );
    if (accepted.length !== participantIds.length) {
      throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_NOT_FRIEND, 400);
    }
  }

  private async getOwnedTemplateExercises(
    currentUserId: string,
    templateId: string,
  ) {
    const templateRows = await this.db.db
      .select()
      .from(workoutTemplates)
      .where(
        and(
          eq(workoutTemplates.id, templateId),
          eq(workoutTemplates.userId, currentUserId),
        ),
      )
      .limit(1);
    if (!templateRows[0]) {
      throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
    }

    const result = await this.db.db.execute(sql`
      SELECT
        wte.exercise_id,
        e.is_removed
      FROM workout_template_exercises wte
      JOIN exercises e ON e.id = wte.exercise_id
      WHERE wte.template_id = ${templateId}
      ORDER BY wte.position ASC
    `);
    const rows = getRows(result);
    if (rows.some((row) => row.is_removed)) {
      throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE, 400);
    }
    return rows.map((row) => ({ exerciseId: row.exercise_id as string }));
  }

  private async ensureNoActiveWorkout(userIds: string[], db: any = this.db.db) {
    const rows = await db
      .select({ id: workouts.id })
      .from(workouts)
      .innerJoin(
        workoutParticipants,
        eq(workoutParticipants.workoutId, workouts.id),
      )
      .where(
        and(
          eq(workouts.status, WorkoutStatus.ACTIVE),
          inArray(workoutParticipants.userId, userIds),
        ),
      )
      .limit(1);
    if (rows[0]) {
      throw new AppException(ErrorCode.WORKOUT_ACTIVE_ALREADY_EXISTS, 400);
    }
  }

  private async lockActiveWorkoutParticipants(userIds: string[], db: any) {
    for (const userId of [...userIds].sort()) {
      await db.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${userId}))`);
    }
  }

  private async findWorkout(workoutId: string, db: any = this.db.db) {
    const rows = await db
      .select()
      .from(workouts)
      .where(eq(workouts.id, workoutId))
      .limit(1);
    return rows[0] as WorkoutRecord | undefined;
  }

  private async ensureParticipant(
    currentUserId: string,
    workoutId: string,
    db: any = this.db.db,
  ) {
    const rows = await db
      .select()
      .from(workoutParticipants)
      .where(
        and(
          eq(workoutParticipants.workoutId, workoutId),
          eq(workoutParticipants.userId, currentUserId),
        ),
      )
      .limit(1);
    if (!rows[0])
      throw new AppException(ErrorCode.WORKOUT_NOT_PARTICIPANT, 403);
  }

  private async ensureBlockBelongsToWorkout(
    blockId: string,
    workoutId: string,
  ) {
    const rows = await this.db.db
      .select()
      .from(workoutBlocks)
      .where(
        and(
          eq(workoutBlocks.id, blockId),
          eq(workoutBlocks.workoutId, workoutId),
        ),
      )
      .limit(1);
    if (!rows[0])
      throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
  }

  private async ensureExerciseAvailable(exerciseId: string) {
    const rows = await this.db.db
      .select()
      .from(exercises)
      .where(eq(exercises.id, exerciseId))
      .limit(1);
    const exercise = rows[0];
    if (!exercise) throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    if (exercise.isRemoved) {
      throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE, 400);
    }
  }

  private async getParticipants(workoutId: string) {
    const result = await this.db.db.execute(sql`
      SELECT u.id, u.username
      FROM workout_participants wp
      JOIN users u ON u.id = wp.user_id
      WHERE wp.workout_id = ${workoutId}
      ORDER BY wp.joined_at ASC
    `);
    return getRows(result).map((row) => ({
      id: row.id,
      username: row.username,
    }));
  }

  private async getParticipantRows(workoutId: string, db: any = this.db.db) {
    return db
      .select()
      .from(workoutParticipants)
      .where(eq(workoutParticipants.workoutId, workoutId));
  }

  private async buildWorkoutResponse(workout: WorkoutRecord) {
    const participants = await this.getParticipants(workout.id);
    const blockRows = await this.db.db
      .select()
      .from(workoutBlocks)
      .where(eq(workoutBlocks.workoutId, workout.id))
      .orderBy(workoutBlocks.position);

    const blocks = await Promise.all(
      blockRows.map((block) => this.getBlockResponse(workout.id, block.id)),
    );

    return {
      id: workout.id,
      name: workout.name,
      createdBy: workout.createdBy,
      status: workout.status,
      startedAt: workout.startedAt,
      completedAt: workout.completedAt,
      participants,
      blocks,
    };
  }

  private async getBlockResponse(workoutId: string, blockId: string) {
    const blockRows = await this.db.db
      .select()
      .from(workoutBlocks)
      .where(
        and(
          eq(workoutBlocks.id, blockId),
          eq(workoutBlocks.workoutId, workoutId),
        ),
      )
      .limit(1);
    const block = blockRows[0];
    if (!block) throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);

    const result = await this.db.db.execute(sql`
      SELECT
        u.id AS user_id,
        u.username,
        e.id AS exercise_id,
        e.name_pl,
        e.name_en,
        e.body_part,
        e.is_bodyweight,
        e.is_cardio,
        e.allow_weight_increment,
        wes.id AS set_id,
        wes.position AS set_position,
        wes.reps,
        wes.weight,
        wes.duration_seconds,
        wes.is_warming,
        wes.created_at AS set_created_at,
        wes.updated_at AS set_updated_at
      FROM workout_block_exercises wbe
      JOIN users u ON u.id = wbe.user_id
      JOIN exercises e ON e.id = wbe.exercise_id
      LEFT JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE wbe.block_id = ${blockId}
      ORDER BY u.username ASC, wes.position ASC
    `);
    const assignments = new Map<string, any>();
    for (const row of getRows(result)) {
      if (!assignments.has(row.user_id)) {
        assignments.set(row.user_id, {
          user: {
            id: row.user_id,
            username: row.username,
          },
          exercise: toExercisePreview(row),
          sets: [],
          previousSets: [],
        });
      }
      if (row.set_id) {
        assignments.get(row.user_id).sets.push(
          toSetResponse({
            id: row.set_id,
            position: row.set_position,
            reps: row.reps,
            weight: row.weight,
            durationSeconds: row.duration_seconds,
            isWarming: row.is_warming,
            createdAt: row.set_created_at,
            updatedAt: row.set_updated_at,
          }),
        );
      }
    }

    for (const assignment of assignments.values()) {
      assignment.previousSets = await this.getPreviousExerciseSets(
        workoutId,
        assignment.user.id,
        assignment.exercise.id,
      );
      const pbSetIds = await this.getPersonalBestSetIds(
        workoutId,
        assignment.user.id,
        assignment.exercise.id,
      );
      for (const set of assignment.sets) {
        set.isPb = pbSetIds.has(set.id);
      }
    }

    return {
      id: block.id,
      position: block.position,
      exercises: Array.from(assignments.values()),
    };
  }

  private async getExercisePreview(exerciseId: string) {
    const rows = await this.db.db
      .select()
      .from(exercises)
      .where(eq(exercises.id, exerciseId))
      .limit(1);
    return toExercisePreview(rows[0] as WorkoutExerciseRecord);
  }

  private async getPreviousExerciseSets(
    currentWorkoutId: string,
    userId: string,
    exerciseId: string,
  ) {
    const result = await this.db.db.execute(sql`
      WITH last_workout AS (
        SELECT DISTINCT previous.id,
          previous.completed_at,
          previous.started_at,
          previous.created_at
        FROM workouts current_workout
        JOIN workouts previous
          ON previous.status = ${WorkoutStatus.COMPLETED}
          AND previous.id <> current_workout.id
          AND previous.started_at < COALESCE(
            current_workout.started_at,
            current_workout.created_at
          )
        JOIN workout_participants wp
          ON wp.workout_id = previous.id
          AND wp.user_id = ${userId}
        JOIN workout_blocks previous_block
          ON previous_block.workout_id = previous.id
        JOIN workout_block_exercises previous_assignment
          ON previous_assignment.block_id = previous_block.id
          AND previous_assignment.user_id = ${userId}
          AND previous_assignment.exercise_id = ${exerciseId}
        JOIN workout_exercise_sets previous_set
          ON previous_set.workout_block_exercise_id = previous_assignment.id
          AND num_nonnulls(previous_set.reps, previous_set.weight, previous_set.duration_seconds) > 0
        WHERE current_workout.id = ${currentWorkoutId}
        ORDER BY previous.completed_at DESC NULLS LAST,
          previous.started_at DESC NULLS LAST,
          previous.created_at DESC
        LIMIT 1
      )
      SELECT
        wes.id,
        wes.position,
        wes.reps,
        wes.weight,
        wes.duration_seconds,
        wes.is_warming,
        wes.created_at,
        wes.updated_at
      FROM last_workout lw
      JOIN workout_blocks wb ON wb.workout_id = lw.id
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ${userId}
        AND wbe.exercise_id = ${exerciseId}
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE num_nonnulls(wes.reps, wes.weight, wes.duration_seconds) > 0
      ORDER BY wb.position ASC, wes.position ASC
    `);
    return getRows(result).map(toSetResponse);
  }

  private async getPersonalBestSetIds(
    workoutId: string,
    userId: string,
    exerciseId: string,
  ) {
    const historical = await this.db.db.execute(sql`
      SELECT wes.reps, wes.weight
      FROM workouts w
      JOIN workout_blocks wb ON wb.workout_id = w.id
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ${userId}
        AND wbe.exercise_id = ${exerciseId}
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE w.status = ${WorkoutStatus.COMPLETED}
      AND w.id <> ${workoutId}
      AND wes.is_warming = false
      AND wes.reps IS NOT NULL
      AND wes.weight IS NOT NULL
    `);

    let best = 0;
    for (const row of getRows(historical)) {
      const estimated = estimatedOneRepMax(row.reps, row.weight);
      if (estimated !== null) best = Math.max(best, estimated);
    }

    const current = await this.db.db.execute(sql`
      SELECT wes.id, wes.reps, wes.weight
      FROM workout_blocks wb
      JOIN workout_block_exercises wbe
        ON wbe.block_id = wb.id
        AND wbe.user_id = ${userId}
        AND wbe.exercise_id = ${exerciseId}
      JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE wb.workout_id = ${workoutId}
      AND wes.is_warming = false
      AND wes.reps IS NOT NULL
      AND wes.weight IS NOT NULL
      ORDER BY wb.position ASC, wes.position ASC
    `);

    const pbSetIds = new Set<string>();
    for (const row of getRows(current)) {
      const estimated = estimatedOneRepMax(row.reps, row.weight);
      if (estimated !== null && estimated > best) {
        best = estimated;
        pbSetIds.add(String(row.id));
      }
    }
    return pbSetIds;
  }

  private async getOwnAssignmentContext(
    currentUserId: string,
    workoutId: string,
    blockId: string,
    transaction?: WorkoutTransaction,
  ) {
    const db = transaction ?? this.db.db;
    const workout = await this.findWorkout(workoutId, db);
    if (!workout || workout.status === WorkoutStatus.REMOVED) {
      throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    }
    if (workout.status !== WorkoutStatus.ACTIVE) {
      throw new AppException(ErrorCode.WORKOUT_NOT_ACTIVE, 400);
    }
    await this.ensureParticipant(currentUserId, workoutId, db);

    const result = await db.execute(sql`
      SELECT
        wbe.id AS assignment_id,
        e.id AS exercise_id,
        e.name_pl,
        e.name_en,
        e.body_part,
        e.is_bodyweight,
        e.is_cardio,
        e.allow_weight_increment
      FROM workout_blocks wb
      JOIN workout_block_exercises wbe ON wbe.block_id = wb.id
      JOIN exercises e ON e.id = wbe.exercise_id
      WHERE wb.id = ${blockId}
      AND wb.workout_id = ${workoutId}
      AND wbe.user_id = ${currentUserId}
      LIMIT 1
      ${transaction ? sql`FOR UPDATE OF wbe` : sql``}
    `);
    const row = getRows(result)[0];
    if (!row) {
      await this.ensureBlockBelongsToWorkout(blockId, workoutId);
      throw new AppException(ErrorCode.WORKOUT_BLOCK_EXERCISE_NOT_FOUND, 404);
    }

    return {
      assignmentId: row.assignment_id,
      exercise: toExercisePreview(row),
    };
  }

  private async getSetForAssignment(
    workoutBlockExerciseId: string,
    setId: string,
    db: any = this.db.db,
  ) {
    const rows = await db
      .select()
      .from(workoutExerciseSets)
      .where(
        and(
          eq(workoutExerciseSets.id, setId),
          eq(
            workoutExerciseSets.workoutBlockExerciseId,
            workoutBlockExerciseId,
          ),
        ),
      )
      .limit(1);
    return rows[0] as WorkoutSetRecord | undefined;
  }

  private async ensureSetNotOwnedByAnotherParticipant(
    blockId: string,
    setId: string,
    db: any = this.db.db,
  ) {
    const result = await db.execute(sql`
      SELECT wes.id
      FROM workout_exercise_sets wes
      JOIN workout_block_exercises wbe ON wbe.id = wes.workout_block_exercise_id
      WHERE wes.id = ${setId}
      AND wbe.block_id = ${blockId}
      LIMIT 1
    `);
    if (getRows(result)[0]) {
      throw new AppException(ErrorCode.WORKOUT_SET_NOT_OWNER, 403);
    }
  }

  private validateSetPayload(
    dto: WorkoutSetDto,
    exercise: any,
    allowPartial: boolean,
  ) {
    const reps = dto.reps;
    const weight = dto.weight;
    const durationSeconds = dto.durationSeconds;

    if (exercise.isCardio) {
      if (reps !== undefined)
        throw new AppException(ErrorCode.WORKOUT_SET_REPS_NOT_ALLOWED, 400);
      if (weight !== undefined)
        throw new AppException(ErrorCode.WORKOUT_SET_WEIGHT_NOT_ALLOWED, 400);
      if (!allowPartial && durationSeconds === undefined) {
        throw new AppException(ErrorCode.WORKOUT_SET_INVALID_DURATION, 400);
      }
      if (
        durationSeconds !== undefined &&
        (!Number.isInteger(durationSeconds) || durationSeconds <= 0)
      ) {
        throw new AppException(ErrorCode.WORKOUT_SET_INVALID_DURATION, 400);
      }
      return {
        reps: null,
        weight: null,
        durationSeconds: durationSeconds ?? null,
      };
    }

    if (exercise.isBodyweight) {
      if (weight !== undefined)
        throw new AppException(ErrorCode.WORKOUT_SET_WEIGHT_NOT_ALLOWED, 400);
      if (durationSeconds !== undefined) {
        throw new AppException(ErrorCode.WORKOUT_SET_DURATION_NOT_ALLOWED, 400);
      }
      if (!allowPartial && reps === undefined) {
        throw new AppException(ErrorCode.WORKOUT_SET_INVALID_REPS, 400);
      }
      if (reps !== undefined && (!Number.isInteger(reps) || reps <= 0)) {
        throw new AppException(ErrorCode.WORKOUT_SET_INVALID_REPS, 400);
      }
      return {
        reps: reps ?? null,
        weight: null,
        durationSeconds: null,
      };
    }

    if (durationSeconds !== undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_DURATION_NOT_ALLOWED, 400);
    }
    if (!allowPartial && reps === undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_INVALID_REPS, 400);
    }
    if (!allowPartial && weight === undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_INVALID_WEIGHT, 400);
    }
    if (reps !== undefined && (!Number.isInteger(reps) || reps <= 0)) {
      throw new AppException(ErrorCode.WORKOUT_SET_INVALID_REPS, 400);
    }
    if (weight !== undefined && weight < 0) {
      throw new AppException(ErrorCode.WORKOUT_SET_INVALID_WEIGHT, 400);
    }
    return {
      reps: reps ?? null,
      weight: weight === undefined ? null : String(weight),
      durationSeconds: null,
    };
  }
}

function getRows(result: any): any[] {
  return Array.isArray(result) ? result : (result.rows ?? []);
}

function toExercisePreview(row: any) {
  return {
    id: row.id ?? row.exercise_id,
    namePl: row.namePl ?? row.name_pl,
    nameEn: row.nameEn ?? row.name_en,
    bodyPart: row.bodyPart ?? row.body_part,
    isBodyweight: row.isBodyweight ?? row.is_bodyweight,
    isCardio: row.isCardio ?? row.is_cardio,
    allowWeightIncrement:
      row.allowWeightIncrement ?? row.allow_weight_increment,
  };
}

function estimatedOneRepMax(reps: unknown, weight: unknown): number | null {
  const parsedReps = Number(reps);
  const parsedWeight = Number(weight);
  if (!Number.isFinite(parsedReps) || parsedReps <= 0) return null;
  if (!Number.isFinite(parsedWeight) || parsedWeight <= 0) return null;
  return parsedWeight * (1 + parsedReps / 30);
}

function numericToNumber(value: unknown) {
  if (value === null || value === undefined) return undefined;
  return Number(value);
}

function toSetResponse(set: any) {
  return {
    id: set.id,
    position: set.position,
    reps: set.reps ?? null,
    weight:
      set.weight === null || set.weight === undefined
        ? null
        : Number(set.weight),
    durationSeconds: set.durationSeconds ?? set.duration_seconds ?? null,
    isWarming: set.isWarming ?? set.is_warming ?? false,
    isPb: set.isPb ?? false,
    createdAt: set.createdAt,
    updatedAt: set.updatedAt,
  };
}
