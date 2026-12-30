import { maskWorkoutName } from "./workout-name";
import { getWorkoutSource } from "./workout-source";
import { canReadTemplate } from "../workout-templates/template-access";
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
import { UpdateWorkoutNoteDto, WorkoutNoteResponseDto } from "./dto/workout-note.dto";
import { WorkoutSetDto } from "./dto/workout-set.dto";
import type { WorkoutBlockExerciseResponseDto } from "./responses/workout.response";
import { historySummaryColumns, toHistorySummary } from "./history-summary";
import { scoredSets } from "./personal-bests";
import { WorkoutStatus } from "./workout-status";

type WorkoutRecord = typeof workouts.$inferSelect;
type WorkoutBlockRecord = typeof workoutBlocks.$inferSelect;
type WorkoutExerciseRecord = typeof exercises.$inferSelect;
type WorkoutSetRecord = typeof workoutExerciseSets.$inferSelect;
type WorkoutTransaction = Parameters<
  Parameters<DatabaseService["db"]["transaction"]>[0]
>[0];

type SetHistory = {
  records: Set<string>;
  previous: Map<string, ReturnType<typeof toSetResponse>[]>;
};

@Injectable()
export class WorkoutsService {
  constructor(private readonly db: DatabaseService) {}

  async create(currentUserId: string, dto: CreateWorkoutDto) {
    const participantIds = dto.participants ?? [];
    if (!dto.plannedWorkoutId) await this.validateCreateParticipants(currentUserId, participantIds);
    const templateId =
      typeof dto.templateId === "string" && dto.templateId.trim().length > 0
        ? dto.templateId
        : undefined;
    if ([templateId, dto.repeatWorkoutId, dto.plannedWorkoutId].filter(Boolean).length > 1 || (dto.repeatParticipantId && !dto.repeatWorkoutId)) {
      throw new AppException(ErrorCode.VALIDATION_ERROR, 400);
    }
    const templateExercises = templateId
      ? await this.getAccessibleTemplateExercises(currentUserId, templateId)
      : [];

    const workout = await this.db.db.transaction(async (tx) => {
      let finalParticipantIds = [currentUserId, ...participantIds];
      let plannedName: string | undefined;
      let plannedExercises: { exerciseId: string; setsCount: number }[] | undefined;
      if (dto.plannedWorkoutId) {
        const { rows: [scheduled] } = await tx.execute<{ name: string }>(sql`
          SELECT p.name FROM planned_workouts p
          JOIN planned_workout_members m ON m.plan_id=p.id
          WHERE p.id=${dto.plannedWorkoutId} AND m.user_id=${currentUserId} AND m.status='ACCEPTED'
            AND (p.starts_at AT TIME ZONE 'Europe/Warsaw')::date=(now() AT TIME ZONE 'Europe/Warsaw')::date
            AND p.ends_at>now() FOR UPDATE OF p
        `);
        if (!scheduled) throw new AppException(ErrorCode.NOT_FOUND, 404);
        plannedName = scheduled.name;
        const confirmed = await tx.execute<{ id: string }>(sql`
          SELECT user_id AS id FROM planned_workout_members
          WHERE plan_id=${dto.plannedWorkoutId} AND status='ACCEPTED'
        `);
        finalParticipantIds = confirmed.rows.map(person => person.id);
        if (!finalParticipantIds.includes(currentUserId)) throw new AppException(ErrorCode.NOT_FOUND, 404);
        if (dto.participants && (participantIds.length + 1 !== finalParticipantIds.length ||
          finalParticipantIds.some(id => id !== currentUserId && !participantIds.includes(id))))
          throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_INVALID, 409);
        const copied = await tx.execute<{ exerciseId: string; setsCount: number; removed: boolean }>(sql`
          SELECT i.exercise_id AS "exerciseId", i.sets_count AS "setsCount", e.is_removed AS removed
          FROM planned_workout_exercises i JOIN exercises e ON e.id=i.exercise_id
          WHERE i.plan_id=${dto.plannedWorkoutId} ORDER BY i.position FOR SHARE OF e
        `);
        if (copied.rows.some(row => row.removed)) throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE);
        plannedExercises = copied.rows;
      }
      await this.lockActiveWorkoutParticipants(finalParticipantIds, tx);
      await this.ensureNoActiveWorkout(finalParticipantIds, tx);

      const source = dto.repeatWorkoutId
        ? await getWorkoutSource(tx, currentUserId, dto.repeatWorkoutId, dto.repeatParticipantId)
        : undefined;
      if (source?.blocks.some(block => block.is_removed)) {
        throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE, 400);
      }
      const name = dto.name?.trim() || plannedName || source?.name;
      if (!name) throw new AppException(ErrorCode.VALIDATION_ERROR, 400);
      const plan: { exerciseId: string; assignmentId?: string; setsCount?: number }[] = source
        ? source.blocks.map(row => ({ exerciseId: row.exercise_id, assignmentId: row.assignment_id }))
        : plannedExercises ?? templateExercises;

      const [created] = await tx
        .insert(workouts)
        .values({
          name,
          isRepeat: Boolean(source),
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

      for (const [index, exercise] of plan.entries()) {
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
            exerciseId: exercise.exerciseId,
          })),
        );

        if (exercise.assignmentId) {
          await tx.execute(sql`
            INSERT INTO workout_exercise_sets (workout_block_exercise_id, position, is_warming)
            SELECT a.id, s.position, s.is_warming
            FROM workout_block_exercises a CROSS JOIN workout_exercise_sets s
            WHERE a.block_id = ${block.id} AND s.workout_block_exercise_id = ${exercise.assignmentId}
          `);
        } else if (exercise.setsCount) {
          await tx.execute(sql`
            INSERT INTO workout_exercise_sets (workout_block_exercise_id, position)
            SELECT a.id, n
            FROM workout_block_exercises a
            CROSS JOIN generate_series(1, ${exercise.setsCount}::int) AS n
            WHERE a.block_id = ${block.id}
          `);
        }
      }

      if (dto.plannedWorkoutId) {
        await tx.execute(sql`DELETE FROM planned_workouts WHERE id=${dto.plannedWorkoutId}`);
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
      SELECT w.id, w.name, w.status, w.started_at, w.completed_at,
        (SELECT count(*)::int FROM workout_blocks b WHERE b.workout_id = w.id) AS blocks_count,
        ${historySummaryColumns(currentUserId)}
      FROM workouts w
      JOIN workout_participants current_wp
        ON current_wp.workout_id = w.id AND current_wp.user_id = ${currentUserId}
      WHERE w.status <> ${WorkoutStatus.REMOVED}
      ${statusFilter}
      ORDER BY w.started_at DESC NULLS LAST, w.id DESC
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

    const items = getRows(result).map(row => ({
      id: row.id,
      name: row.name,
      status: row.status,
      ...toHistorySummary(row),
      blocksCount: row.blocks_count,
    }));
    const totalCount = Number(getRows(totalResult)[0]?.total_count ?? 0);

    return {
      items,
      meta: createPaginationMeta(pagination.page, pagination.limit, totalCount),
    };
  }

  async getById(currentUserId: string, workoutId: string, access: "participant" | "preview" = "participant") {
    const workout = await this.findWorkout(workoutId);
    if (!workout || workout.status === WorkoutStatus.REMOVED) {
      throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    }
    if (access === "participant") {
      await this.ensureParticipant(currentUserId, workoutId);
      return this.buildWorkoutResponse(workout);
    }
    const scope = await this.previewScope(currentUserId, workoutId);
    return this.buildWorkoutResponse(
      scope?.hidden ? { ...workout, name: maskWorkoutName(workout.name) } : workout,
      scope?.friendIds,
    );
  }

  private async previewScope(viewer: string, workoutId: string) {
    if (await this.isParticipant(viewer, workoutId)) return undefined;
    const result = await this.db.db.execute(sql`
      SELECT u.id, u.show_workout_names_to_friends AND owner.show_workout_names_to_friends AS visible
      FROM workout_participants p
      JOIN workouts w ON w.id = p.workout_id
      JOIN users owner ON owner.id = w.created_by
      JOIN users u ON u.id = p.user_id
      WHERE p.workout_id = ${workoutId} AND w.status <> ${WorkoutStatus.REMOVED}
        AND EXISTS (
          SELECT 1 FROM friendships f WHERE f.status = ${FriendshipStatus.ACCEPTED}
            AND ((f.sender_id = ${viewer} AND f.receiver_id = p.user_id)
              OR (f.receiver_id = ${viewer} AND f.sender_id = p.user_id))
        )
    `);
    const friends = getRows(result);
    if (!friends.length) throw new AppException(ErrorCode.WORKOUT_NOT_PARTICIPANT, 403);
    return {
      friendIds: new Set<string>(friends.map(row => row.id)),
      hidden: friends.some(row => !row.visible),
    };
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
        .set({ exerciseId, nextNote: exerciseId === assignment.exercise.id ? undefined : null, updatedAt: new Date() } as Partial<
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

    return this.getBlocks(workoutId, blocks);
  }

  async getBlock(currentUserId: string, workoutId: string, blockId: string) {
    const workout = await this.findWorkout(workoutId);
    if (!workout || workout.status === WorkoutStatus.REMOVED) {
      throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
    }
    const scope = await this.previewScope(currentUserId, workoutId);
    return this.getBlockResponse(workoutId, blockId, scope?.friendIds);
  }

  async getNote(userId: string, workoutId: string, blockId: string) {
    const { exercise } = await this.getOwnAssignmentContext(userId, workoutId, blockId);
    return this.readNotes(this.db.db, userId, workoutId, exercise.id);
  }

  async updateNote(
    userId: string,
    workoutId: string,
    blockId: string,
    dto: UpdateWorkoutNoteDto,
  ) {
    return this.db.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM workouts WHERE id = ${workoutId} FOR UPDATE`);
      const { exercise } = await this.getOwnAssignmentContext(userId, workoutId, blockId, tx);
      if (exercise.id !== dto.exerciseId) {
        throw new AppException(ErrorCode.WORKOUT_BLOCK_EXERCISE_NOT_FOUND, 404);
      }

      // Repeated blocks of the same exercise share one reminder.
      await tx.execute(sql`
        UPDATE workout_block_exercises a
        SET next_note = ${dto.note.trim() || null}, updated_at = now()
        FROM workout_blocks b
        WHERE b.id = a.block_id AND b.workout_id = ${workoutId}
          AND a.user_id = ${userId} AND a.exercise_id = ${exercise.id}
      `);
      return this.readNotes(tx, userId, workoutId, exercise.id);
    });
  }

  private async readNotes(
    db: DatabaseService["db"] | WorkoutTransaction,
    userId: string,
    workoutId: string,
    exerciseId: string,
  ): Promise<WorkoutNoteResponseDto> {
    const result = await db.execute(sql`
      SELECT
        max(a.next_note) FILTER (WHERE w.status = 'COMPLETED') AS previous_note,
        max(a.next_note) FILTER (WHERE w.id = ${workoutId}) AS next_note
      FROM workout_block_exercises a
      JOIN workout_blocks b ON b.id = a.block_id
      JOIN workouts w ON w.id = b.workout_id
      WHERE a.user_id = ${userId} AND a.exercise_id = ${exerciseId}
        AND a.next_note IS NOT NULL AND w.status <> 'REMOVED'
    `);
    const [row] = getRows(result);
    return { exerciseId, previousNote: row.previous_note, nextNote: row.next_note };
  }

  async addSet(
    currentUserId: string,
    workoutId: string,
    blockId: string,
    dto: WorkoutSetDto,
  ) {
    let createdSet: ReturnType<typeof toSetResponse> | undefined;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        createdSet = await this.db.db.transaction(async (tx) => {
          const assignment = await this.getOwnAssignmentContext(
            currentUserId,
            workoutId,
            blockId,
            tx,
          );
          // "Add set" sends only the warm-up flag until the participant enters a result.
          const isEmptySet = typeof dto.isWarming === "boolean" &&
            dto.reps === undefined && dto.weight === undefined && dto.durationSeconds === undefined;
          const values = this.validateSetPayload(dto, assignment.exercise, isEmptySet);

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
          const [response] = await this.mapSavedSets(
            tx,
            workoutId,
            assignment.assignmentId,
            [created],
          );
          return response;
        });
        break;
      } catch (err: any) {
        if (err?.code !== "23505" || attempt === 2) throw err;
      }
    }

    if (!createdSet) throw new AppException(ErrorCode.FRIENDSHIP_CONFLICT, 409);
    return createdSet;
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
          isPrefilled: false,
          updatedAt: new Date(),
        } as Partial<WorkoutSetRecord>)
        .where(eq(workoutExerciseSets.id, setId))
        .returning();
      const [response] = await this.mapSavedSets(
        tx,
        workoutId,
        assignment.assignmentId,
        [updated],
      );
      return response;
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

    return this.db.db.transaction(async (tx) => {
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
      const remainingSets = await tx
        .select()
        .from(workoutExerciseSets)
        .where(
          eq(
            workoutExerciseSets.workoutBlockExerciseId,
            assignment.assignmentId,
          ),
        )
        .orderBy(workoutExerciseSets.position);
      return this.mapSavedSets(
        tx,
        workoutId,
        assignment.assignmentId,
        remainingSets,
      );
    });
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
    return this.db.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT id FROM workouts WHERE id = ${workoutId} FOR UPDATE`);
      const workout = await this.findWorkout(workoutId, tx);
      if (!workout || workout.status === WorkoutStatus.REMOVED) {
        throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
      }
      await this.ensureParticipant(currentUserId, workoutId, tx);
      if (workout.status === WorkoutStatus.COMPLETED) {
        throw new AppException(ErrorCode.WORKOUT_ALREADY_COMPLETED, 400);
      }

      const completedAt = new Date();
      const [updated] = await tx
        .update(workouts)
        .set({
          status: WorkoutStatus.COMPLETED,
          completedAt,
          updatedAt: completedAt,
        } as Partial<WorkoutRecord>)
        .where(eq(workouts.id, workoutId))
        .returning();

      // Completing the workout accepts the remaining prefilled values.
      await tx.execute(sql`
        UPDATE workout_exercise_sets s SET is_prefilled = false
        FROM workout_block_exercises a JOIN workout_blocks b ON b.id = a.block_id
        WHERE s.workout_block_exercise_id = a.id AND b.workout_id = ${workoutId}
          AND s.is_prefilled
      `);

      // Consume only earlier notes. A new note written today stays pending.
      await tx.execute(sql`
        UPDATE workout_block_exercises prior SET next_note = NULL
        FROM workout_blocks old_block, workouts old_workout,
             workout_blocks current_block, workout_block_exercises current_assignment
        WHERE prior.next_note IS NOT NULL
          AND old_block.id = prior.block_id AND old_workout.id = old_block.workout_id
          AND old_workout.status = 'COMPLETED' AND old_workout.id <> ${workoutId}
          AND current_block.workout_id = ${workoutId}
          AND current_assignment.block_id = current_block.id
          AND current_assignment.user_id = prior.user_id
          AND current_assignment.exercise_id = prior.exercise_id
      `);
      return updated;
    });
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

  private async getAccessibleTemplateExercises(
    currentUserId: string,
    templateId: string,
  ) {
    const templateRows = await this.db.db
      .select()
      .from(workoutTemplates)
      .where(
        and(
          eq(workoutTemplates.id, templateId),
          canReadTemplate(currentUserId),
        ),
      )
      .limit(1);
    if (!templateRows[0]) {
      throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
    }

    const result = await this.db.db.execute(sql`
      SELECT
        wte.exercise_id,
        wte.sets_count,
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
    return rows.map((row) => ({ exerciseId: row.exercise_id as string, setsCount: row.sets_count as number }));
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

  private async buildWorkoutResponse(workout: WorkoutRecord, friendIds?: Set<string>) {
    const participants = (await this.getParticipants(workout.id))
      .filter(person => !friendIds || friendIds.has(person.id));
    const blockRows = await this.db.db
      .select()
      .from(workoutBlocks)
      .where(eq(workoutBlocks.workoutId, workout.id))
      .orderBy(workoutBlocks.position);

    const blocks = await this.getBlocks(workout.id, blockRows, friendIds);

    return {
      id: workout.id,
      name: workout.name,
      isRepeat: workout.isRepeat,
      createdBy: workout.createdBy,
      status: workout.status,
      startedAt: workout.startedAt,
      completedAt: workout.completedAt,
      participants,
      blocks,
    };
  }

  private async getBlockResponse(workoutId: string, blockId: string, friendIds?: Set<string>) {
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

    const [response] = await this.getBlocks(workoutId, [block], friendIds);
    if (!response) throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
    return response;
  }

  private async getBlocks(workoutId: string, blocks: WorkoutBlockRecord[], friendIds?: Set<string>) {
    if (!blocks.length) return [];
    const blockIds = sql.join(
      blocks.map((block) => sql`${block.id}`),
      sql`, `,
    );
    const { records, previous } = await this.getSetHistory(
      workoutId,
      blocks.length === 1 ? blocks[0].id : undefined,
    );
    const result = await this.db.db.execute(sql`
      SELECT
        wbe.block_id,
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
        wes.is_prefilled,
        wes.created_at AS set_created_at,
        wes.updated_at AS set_updated_at
      FROM workout_block_exercises wbe
      JOIN users u ON u.id = wbe.user_id
      JOIN exercises e ON e.id = wbe.exercise_id
      LEFT JOIN workout_exercise_sets wes ON wes.workout_block_exercise_id = wbe.id
      WHERE wbe.block_id IN (${blockIds})
      ORDER BY u.username ASC, wes.position ASC
    `);
    const byBlock = new Map<
      string,
      Map<string, WorkoutBlockExerciseResponseDto>
    >();
    for (const row of getRows(result)) {
      if (friendIds && !friendIds.has(row.user_id)) continue;
      const assignments =
        byBlock.get(row.block_id) ??
        new Map<string, WorkoutBlockExerciseResponseDto>();
      byBlock.set(row.block_id, assignments);
      if (!assignments.has(row.user_id)) {
        assignments.set(row.user_id, {
          user: {
            id: row.user_id,
            username: row.username,
          },
          exercise: toExercisePreview(row),
          sets: [],
          previousSets: friendIds ? [] : previous.get(`${row.user_id}:${row.exercise_id}`) ?? [],
        });
      }
      if (row.set_id && !(friendIds && row.is_prefilled)) {
        assignments.get(row.user_id).sets.push(
          toSetResponse({
            id: row.set_id,
            isPb: records.has(row.set_id),
            position: row.set_position,
            reps: row.reps,
            weight: row.weight,
            durationSeconds: row.duration_seconds,
            isWarming: row.is_warming,
            isPrefilled: row.is_prefilled,
            createdAt: row.set_created_at,
            updatedAt: row.set_updated_at,
          }),
        );
      }
    }

    return blocks.filter(block => !friendIds || byBlock.has(block.id)).map((block) => ({
      id: block.id,
      position: block.position,
      exercises: Array.from(byBlock.get(block.id)?.values() ?? []),
    }));
  }

  private async getExercisePreview(exerciseId: string) {
    const rows = await this.db.db
      .select()
      .from(exercises)
      .where(eq(exercises.id, exerciseId))
      .limit(1);
    return toExercisePreview(rows[0] as WorkoutExerciseRecord);
  }

  private async mapSavedSets(
    tx: WorkoutTransaction,
    workoutId: string,
    assignmentId: string,
    sets: WorkoutSetRecord[],
  ) {
    if (!sets.length) return [];
    const result = await tx.execute(sql`
      SELECT id FROM (${scoredSets(
        sql`
        (wbe.user_id, wbe.exercise_id) IN (
          SELECT user_id, exercise_id FROM workout_block_exercises WHERE id = ${assignmentId}
        )
      `,
        workoutId,
      )}) scored
      WHERE workout_id = ${workoutId} AND is_pb
    `);
    const records = new Set(getRows(result).map((row) => row.id));
    return sets.map((set) =>
      toSetResponse({ ...set, isPb: records.has(set.id) }),
    );
  }

  private async getSetHistory(
    workoutId: string,
    blockId?: string,
  ): Promise<SetHistory> {
    // Rank earlier workouts separately so an empty current block still gets previous sets.
    const result = await this.db.db.execute(sql`
      WITH scored AS (${scoredSets(
        sql`
        (wbe.user_id, wbe.exercise_id) IN (
          SELECT a.user_id, a.exercise_id
          FROM workout_block_exercises a JOIN workout_blocks b ON b.id = a.block_id
          WHERE b.workout_id = ${workoutId}
          ${blockId ? sql`AND b.id = ${blockId}` : sql``}
        )
      `,
        workoutId,
      )}),
      ordered AS (
        SELECT s.*, s.workout_id = target.id AS is_current, DENSE_RANK() OVER (
          PARTITION BY s.user_id, s.exercise_id, (s.workout_id = target.id)
          ORDER BY s.completed_at DESC, s.started_at DESC, s.workout_created_at DESC, s.workout_id DESC
        ) AS recency
        FROM scored s JOIN workouts target ON target.id = ${workoutId}
        WHERE target.status = ${WorkoutStatus.ACTIVE} OR
          (COALESCE(s.completed_at, 'infinity'), COALESCE(s.started_at, 'infinity'),
            s.workout_created_at, s.workout_id) <=
          (COALESCE(target.completed_at, 'infinity'), COALESCE(target.started_at, 'infinity'),
            target.created_at, target.id)
      )
      SELECT * FROM ordered WHERE recency = 1 ORDER BY block_position, position
    `);
    const records = new Set<string>();
    const previous: SetHistory["previous"] = new Map();
    for (const row of getRows(result)) {
      if (row.is_current) {
        if (row.is_pb) records.add(row.id);
      } else {
        const key = `${row.user_id}:${row.exercise_id}`;
        const sets = previous.get(key) ?? [];
        sets.push(toSetResponse(row));
        previous.set(key, sets);
      }
    }
    return { records, previous };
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
    isPrefilled: set.isPrefilled ?? set.is_prefilled ?? false,
    isWarming: set.isWarming ?? set.is_warming ?? false,
    isPb: set.isPb ?? set.is_pb ?? false,
    createdAt: set.createdAt ?? set.created_at,
    updatedAt: set.updatedAt ?? set.updated_at,
  };
}
