import {
  WebSocketGateway,
  OnGatewayConnection,
  WebSocketServer,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { JwtService } from "@nestjs/jwt";
import { sql } from "drizzle-orm";
import { Inject, Optional, forwardRef } from "@nestjs/common";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";
import { DatabaseService } from "../database/database.service";
import { workoutParticipants } from "../database/schema";
import { WorkoutsService } from "../workouts/workouts.service";

@WebSocketGateway({ cors: { origin: "*" } })
export class WebsocketGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  constructor(
    private readonly db: DatabaseService,
    @Optional()
    @Inject(forwardRef(() => WorkoutsService))
    private readonly workouts?: WorkoutsService,
  ) {}

  @WebSocketServer()
  server: Server;

  private jwt = new JwtService({
    secret: process.env.JWT_ACCESS_SECRET || "access-secret",
  });

  async handleConnection(client: Socket) {
    try {
      const token = client.handshake?.auth?.token;
      if (!token) throw new AppException(ErrorCode.AUTH_TOKEN_MISSING, 401);
      const payload: any = this.jwt.verify(token);
      (client as any).user = { id: payload.sub };
      await client.join(userRoom(payload.sub));
    } catch (err) {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    // clean up if needed
  }

  @SubscribeMessage("ping")
  onPing(client: Socket, payload: any) {
    if (!(client as any).user) {
      client.emit("error", { code: ErrorCode.AUTH_UNAUTHORIZED });
      return;
    }
    client.emit("pong", { ok: true });
  }

  @SubscribeMessage("workout:join")
  async onWorkoutJoin(
    client: Socket,
    @MessageBody() payload: { workoutId?: string },
  ) {
    const userId = (client as any).user?.id;
    if (!userId) {
      client.emit("error", { code: ErrorCode.AUTH_UNAUTHORIZED });
      return;
    }

    const workoutId = payload?.workoutId;
    if (!workoutId || !(await this.isWorkoutParticipant(userId, workoutId))) {
      client.emit("workout:join-rejected", {
        code: ErrorCode.WORKOUT_NOT_PARTICIPANT,
      });
      return;
    }

    await client.join(workoutRoom(workoutId));
    client.emit("workout:joined", { workoutId });
  }

  @SubscribeMessage("workout:leave")
  async onWorkoutLeave(
    client: Socket,
    @MessageBody() payload: { workoutId?: string },
  ) {
    if (!payload?.workoutId) return;
    await client.leave(workoutRoom(payload.workoutId));
    client.emit("workout:left", { workoutId: payload.workoutId });
  }

  @SubscribeMessage("workout:active")
  async onWorkoutActive(client: Socket) {
    const userId = (client as any).user?.id;
    if (!userId) {
      client.emit("error", { code: ErrorCode.AUTH_UNAUTHORIZED });
      return;
    }
    if (!this.workouts) {
      client.emit("error", { code: ErrorCode.INTERNAL_ERROR });
      return;
    }

    try {
      const workout = await this.workouts.getActive(userId);
      await client.join(workoutRoom(workout.id));
      client.emit("workout:active", workout);
    } catch (err: any) {
      if (err instanceof AppException) {
        const code =
          err.code === ErrorCode.WORKOUT_NOT_FOUND
            ? ErrorCode.WORKOUT_NOT_FOUND
            : err.code;
        client.emit(
          code === ErrorCode.WORKOUT_NOT_FOUND ? "workout:active-not-found" : "error",
          { code },
        );
        return;
      }

      client.emit("error", { code: ErrorCode.INTERNAL_ERROR });
    }
  }

  @SubscribeMessage("workout:leave-workout")
  async onWorkoutLeaveWorkout(
    client: Socket,
    @MessageBody() payload: { workoutId?: string },
  ) {
    const userId = (client as any).user?.id;
    if (!userId) {
      client.emit("error", { code: ErrorCode.AUTH_UNAUTHORIZED });
      return;
    }
    if (!this.workouts) {
      client.emit("error", { code: ErrorCode.INTERNAL_ERROR });
      return;
    }

    const workoutId = payload?.workoutId;
    if (!workoutId) {
      client.emit("error", { code: ErrorCode.VALIDATION_ERROR });
      return;
    }

    try {
      const workout = await this.workouts.getById(userId, workoutId);
      await this.workouts.leave(userId, workoutId);
      this.emitWorkoutParticipantLeft(workoutId, userId, workout.participants, userId);
      await client.leave(workoutRoom(workoutId));
      client.emit("workout:left-workout", { workoutId });
    } catch (err: any) {
      this.emitSocketError(client, err);
    }
  }

  @SubscribeMessage("workout:complete")
  async onWorkoutComplete(
    client: Socket,
    @MessageBody() payload: { workoutId?: string },
  ) {
    const userId = (client as any).user?.id;
    if (!userId) {
      client.emit("error", { code: ErrorCode.AUTH_UNAUTHORIZED });
      return;
    }
    if (!this.workouts) {
      client.emit("error", { code: ErrorCode.INTERNAL_ERROR });
      return;
    }

    const workoutId = payload?.workoutId;
    if (!workoutId) {
      client.emit("error", { code: ErrorCode.VALIDATION_ERROR });
      return;
    }

    try {
      const workout = await this.workouts.getById(userId, workoutId);
      const completed = await this.workouts.complete(userId, workoutId);
      this.emitWorkoutCompleted(
        workoutId,
        completed.completedAt,
        workout.participants,
        userId,
      );
      client.emit("workout:complete-ok", {
        workoutId,
        completedAt: completed.completedAt,
      });
    } catch (err: any) {
      this.emitSocketError(client, err);
    }
  }

  emitWorkoutBlockAdded(workoutId: string, block: any) {
    this.server?.to(workoutRoom(workoutId)).emit("workout:block-added", {
      workoutId,
      block,
    });
  }

  emitWorkoutExerciseChanged(
    workoutId: string,
    blockId: string,
    userId: string,
    exercise: any,
  ) {
    this.server?.to(workoutRoom(workoutId)).emit("workout:exercise-changed", {
      workoutId,
      blockId,
      userId,
      exercise,
    });
  }

  emitWorkoutBlockRemoved(workoutId: string, blockId: string) {
    this.server?.to(workoutRoom(workoutId)).emit("workout:block-removed", {
      workoutId,
      blockId,
    });
  }

  emitWorkoutSetAdded(
    workoutId: string,
    blockId: string,
    userId: string,
    set: any,
  ) {
    this.server?.to(workoutRoom(workoutId)).emit("workout:set-added", {
      workoutId,
      blockId,
      userId,
      set,
    });
  }

  emitWorkoutSetUpdated(
    workoutId: string,
    blockId: string,
    userId: string,
    set: any,
  ) {
    this.server?.to(workoutRoom(workoutId)).emit("workout:set-updated", {
      workoutId,
      blockId,
      userId,
      set,
    });
  }

  emitWorkoutSetRemoved(
    workoutId: string,
    blockId: string,
    userId: string,
    setId: string,
    sets: any[],
  ) {
    this.server?.to(workoutRoom(workoutId)).emit("workout:set-removed", {
      workoutId,
      blockId,
      userId,
      setId,
      sets,
    });
  }

  emitWorkoutBlocksReordered(workoutId: string, blocks: any[]) {
    this.server?.to(workoutRoom(workoutId)).emit("workout:blocks-reordered", {
      workoutId,
      blocks,
    });
  }

  emitWorkoutParticipantLeft(
    workoutId: string,
    userId: string,
    participants: Array<{ id: string }> = [],
    excludedUserId?: string,
  ) {
    const rooms = new Set([workoutRoom(workoutId)]);
    for (const participant of participants) {
      if (participant.id === excludedUserId) continue;
      rooms.add(userRoom(participant.id));
    }

    this.server?.to(Array.from(rooms)).emit("workout:participant-left", {
      workoutId,
      userId,
    });
  }

  emitWorkoutDiscarded(
    workoutId: string,
    participants: Array<{ id: string }> = [],
    excludedUserId?: string,
  ) {
    const rooms = new Set([workoutRoom(workoutId)]);
    for (const participant of participants) {
      if (participant.id === excludedUserId) continue;
      rooms.add(userRoom(participant.id));
    }

    this.server?.to(Array.from(rooms)).emit("workout:discarded", {
      workoutId,
    });
  }

  emitWorkoutCompleted(
    workoutId: string,
    completedAt: Date | null,
    participants: Array<{ id: string }> = [],
    excludedUserId?: string,
  ) {
    const rooms = new Set([workoutRoom(workoutId)]);
    for (const participant of participants) {
      if (participant.id === excludedUserId) continue;
      rooms.add(userRoom(participant.id));
    }

    this.server?.to(Array.from(rooms)).emit("workout:completed", {
      workoutId,
      completedAt,
    });
  }

  emitWorkoutStarted(workout: any, excludedUserId?: string) {
    for (const participant of workout.participants ?? []) {
      if (participant.id === excludedUserId) continue;
      this.server?.to(userRoom(participant.id)).emit("workout:started", {
        workout,
      });
    }
  }

  private async isWorkoutParticipant(userId: string, workoutId: string) {
    const rows = await this.db.db
      .select()
      .from(workoutParticipants)
      .where(
        sql`${workoutParticipants.userId} = ${userId} AND ${workoutParticipants.workoutId} = ${workoutId}`,
      )
      .limit(1);
    return Boolean(rows[0]);
  }

  private emitSocketError(client: Socket, err: any) {
    client.emit("error", {
      code: err instanceof AppException ? err.code : ErrorCode.INTERNAL_ERROR,
    });
  }
}

function workoutRoom(workoutId: string) {
  return `workout:${workoutId}`;
}

function userRoom(userId: string) {
  return `user:${userId}`;
}
