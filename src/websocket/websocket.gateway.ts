import {
  WebSocketGateway,
  OnGatewayConnection,
  WebSocketServer,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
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
  onPing(@ConnectedSocket() client: Socket, @MessageBody() payload: any) {
    if (!(client as any).user) {
      client.emit("error", { code: ErrorCode.AUTH_UNAUTHORIZED });
      return;
    }
    client.emit("pong", { ok: true });
  }

  @SubscribeMessage("workout:join")
  async onWorkoutJoin(
    @ConnectedSocket() client: Socket,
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
    @ConnectedSocket() client: Socket,
    @MessageBody() payload: { workoutId?: string },
  ) {
    if (!payload?.workoutId) return;
    await client.leave(workoutRoom(payload.workoutId));
    client.emit("workout:left", { workoutId: payload.workoutId });
  }

  @SubscribeMessage("workout:active")
  async onWorkoutActive(@ConnectedSocket() client: Socket) {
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
    @ConnectedSocket() client: Socket,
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
      const updated = await this.workouts.getSnapshot(workoutId);
      this.emitWorkoutUpdated(
        workoutId,
        updated,
        workout.participants.map((participant: any) => participant.id),
      );
      await client.leave(workoutRoom(workoutId));
      client.emit("workout:left-workout", { workoutId });
    } catch (err: any) {
      this.emitSocketError(client, err);
    }
  }

  @SubscribeMessage("workout:complete")
  async onWorkoutComplete(
    @ConnectedSocket() client: Socket,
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
      const updated = await this.workouts.getSnapshot(workoutId);
      this.emitWorkoutUpdated(
        workoutId,
        updated,
        workout.participants.map((participant: any) => participant.id),
      );
      client.emit("workout:complete-ok", {
        workoutId,
        completedAt: completed.completedAt,
      });
    } catch (err: any) {
      this.emitSocketError(client, err);
    }
  }

  emitWorkoutUpdated(
    workoutId: string,
    workout: any | null,
    participantIds: string[] = [],
  ) {
    if (!this.server) return;

    const rooms = [
      workoutRoom(workoutId),
      ...participantIds.map((participantId) => userRoom(participantId)),
    ];
    this.server.to(rooms).emit("workout:updated", { workoutId, workout });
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
