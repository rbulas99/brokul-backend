import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Response } from "express";
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { UpdateWorkoutNoteDto, WorkoutNoteResponseDto } from "./dto/workout-note.dto";
import { JwtGuard } from "../auth/jwt.guard";
import {
  paginationHeaders,
  setPaginationHeaders,
} from "../common/pagination/pagination";
import { WebsocketGateway } from "../websocket/websocket.gateway";
import { AddWorkoutExerciseDto } from "./dto/add-workout-exercise.dto";
import { ChangeBlockExerciseDto } from "./dto/change-block-exercise.dto";
import { CreateWorkoutDto } from "./dto/create-workout.dto";
import { ListWorkoutsDto } from "./dto/list-workouts.dto";
import { MoveWorkoutBlockDto } from "./dto/move-workout-block.dto";
import { WorkoutSetDto } from "./dto/workout-set.dto";
import { WorkoutListItemResponseDto } from "./responses/workout-list-item.response";
import {
  WorkoutBlockResponseDto,
  WorkoutResponseDto,
} from "./responses/workout.response";
import { WorkoutStatus } from "./workout-status";
import { WorkoutsService } from "./workouts.service";

@ApiTags("Workouts")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("workouts")
export class WorkoutsController {
  constructor(
    private readonly workouts: WorkoutsService,
    private readonly websocket: WebsocketGateway,
  ) {}

  @ApiOperation({ summary: "Create collaborative workout" })
  @ApiCreatedResponse({ type: WorkoutResponseDto })
  @Post()
  async create(@Req() req: any, @Body() dto: CreateWorkoutDto) {
    const workout = await this.workouts.create(req.user.id, dto);
    this.websocket.emitWorkoutUpdated(
      workout.id,
      workout,
      workout.participants.map((participant: any) => participant.id),
    );
    return workout;
  }

  @ApiOperation({ summary: "List current user's workouts" })
  @ApiQuery({
    name: "status",
    required: false,
    enum: [WorkoutStatus.ACTIVE, WorkoutStatus.COMPLETED],
  })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: WorkoutListItemResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get()
  async list(
    @Req() req: any,
    @Query() query: ListWorkoutsDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.workouts.list(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }

  @ApiOperation({ summary: "Get current user's active workout" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @Get("active")
  async active(@Req() req: any) {
    return this.workouts.getActive(req.user.id);
  }

  @ApiOperation({ summary: "Get workout details or a read-only friend preview" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @Get(":id")
  async get(@Req() req: any, @Param("id") id: string) {
    return this.workouts.getById(req.user.id, id, "preview");
  }

  @ApiOperation({ summary: "Add a workout round with empty sets for each participant" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiCreatedResponse({ type: WorkoutResponseDto })
  @Post(":id/exercises")
  async addExercise(
    @Req() req: any,
    @Param("id") id: string,
    @Body() dto: AddWorkoutExerciseDto,
  ) {
    await this.workouts.addExerciseBlock(
      req.user.id,
      id,
      dto.exerciseId,
      dto.setsCount,
    );
    return this.emitWorkoutUpdated(id);
  }

  @ApiOperation({ summary: "Get workout round details with participant sets" })
  @ApiParam({ name: "workoutId", format: "uuid" })
  @ApiParam({ name: "blockId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutBlockResponseDto })
  @Get(":workoutId/blocks/:blockId")
  async getBlock(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
  ) {
    return this.workouts.getBlock(req.user.id, workoutId, blockId);
  }

  @ApiOperation({ summary: "Read private notes for the current exercise" })
  @ApiOkResponse({ type: WorkoutNoteResponseDto })
  @Get(":workoutId/blocks/:blockId/note")
  getNote(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
  ) {
    return this.workouts.getNote(req.user.id, workoutId, blockId);
  }

  @ApiOperation({ summary: "Save a private note for the next matching workout" })
  @ApiOkResponse({ type: WorkoutNoteResponseDto })
  @Patch(":workoutId/blocks/:blockId/note")
  updateNote(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
    @Body() dto: UpdateWorkoutNoteDto,
  ) {
    return this.workouts.updateNote(req.user.id, workoutId, blockId, dto);
  }

  @ApiOperation({ summary: "Add current participant set to a workout round" })
  @ApiParam({ name: "workoutId", format: "uuid" })
  @ApiParam({ name: "blockId", format: "uuid" })
  @ApiCreatedResponse({ type: WorkoutResponseDto })
  @Post(":workoutId/blocks/:blockId/sets")
  async addSet(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
    @Body() dto: WorkoutSetDto,
  ) {
    await this.workouts.addSet(req.user.id, workoutId, blockId, dto);
    return this.emitWorkoutUpdated(workoutId);
  }

  @ApiOperation({ summary: "Update current participant workout set" })
  @ApiParam({ name: "workoutId", format: "uuid" })
  @ApiParam({ name: "blockId", format: "uuid" })
  @ApiParam({ name: "setId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @Patch(":workoutId/blocks/:blockId/sets/:setId")
  async updateSet(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
    @Param("setId") setId: string,
    @Body() dto: WorkoutSetDto,
  ) {
    await this.workouts.updateSet(
      req.user.id,
      workoutId,
      blockId,
      setId,
      dto,
    );
    return this.emitWorkoutUpdated(workoutId);
  }

  @ApiOperation({ summary: "Delete current participant workout set" })
  @ApiParam({ name: "workoutId", format: "uuid" })
  @ApiParam({ name: "blockId", format: "uuid" })
  @ApiParam({ name: "setId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @HttpCode(200)
  @Delete(":workoutId/blocks/:blockId/sets/:setId")
  async deleteSet(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
    @Param("setId") setId: string,
  ) {
    await this.workouts.deleteSet(
      req.user.id,
      workoutId,
      blockId,
      setId,
    );
    return this.emitWorkoutUpdated(workoutId);
  }

  @ApiOperation({ summary: "Move a workout round to another position" })
  @ApiParam({ name: "workoutId", format: "uuid" })
  @ApiParam({ name: "blockId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @Patch(":workoutId/blocks/:blockId/position")
  async moveBlock(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
    @Body() dto: MoveWorkoutBlockDto,
  ) {
    await this.workouts.moveBlock(
      req.user.id,
      workoutId,
      blockId,
      dto.position,
    );
    return this.emitWorkoutUpdated(workoutId);
  }

  @ApiOperation({ summary: "Change current participant exercise in a block" })
  @ApiParam({ name: "workoutId", format: "uuid" })
  @ApiParam({ name: "blockId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @Patch(":workoutId/blocks/:blockId/exercise")
  async changeExercise(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
    @Body() dto: ChangeBlockExerciseDto,
  ) {
    await this.workouts.changeOwnBlockExercise(
      req.user.id,
      workoutId,
      blockId,
      dto.exerciseId,
    );
    return this.emitWorkoutUpdated(workoutId);
  }

  @ApiOperation({ summary: "Delete a workout round" })
  @ApiParam({ name: "workoutId", format: "uuid" })
  @ApiParam({ name: "blockId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @HttpCode(200)
  @Delete(":workoutId/blocks/:blockId")
  async removeBlock(
    @Req() req: any,
    @Param("workoutId") workoutId: string,
    @Param("blockId") blockId: string,
  ) {
    await this.workouts.removeBlock(req.user.id, workoutId, blockId);
    return this.emitWorkoutUpdated(workoutId);
  }

  @ApiOperation({ summary: "Leave an active collaborative workout" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiNoContentResponse({ description: "Participant left workout" })
  @HttpCode(204)
  @Post(":id/leave")
  async leave(@Req() req: any, @Param("id") id: string) {
    const workout = await this.workouts.getById(req.user.id, id);
    await this.workouts.leave(req.user.id, id);
    await this.emitWorkoutUpdated(
      id,
      workout.participants.map((participant: any) => participant.id),
    );
  }

  @ApiOperation({ summary: "Discard active workout without saving it to history" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiNoContentResponse({ description: "Workout permanently discarded" })
  @HttpCode(204)
  @Delete(":id/discard")
  async discard(@Req() req: any, @Param("id") id: string) {
    const workout = await this.workouts.getById(req.user.id, id);
    await this.workouts.discard(req.user.id, id);
    this.websocket.emitWorkoutUpdated(
      id,
      null,
      workout.participants.map((participant: any) => participant.id),
    );
  }

  @ApiOperation({ summary: "Complete collaborative workout" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: WorkoutResponseDto })
  @Post(":id/complete")
  async complete(@Req() req: any, @Param("id") id: string) {
    const workout = await this.workouts.getById(req.user.id, id);
    await this.workouts.complete(req.user.id, id);
    const completed = await this.workouts.getById(req.user.id, id);
    this.websocket.emitWorkoutUpdated(
      id,
      completed,
      workout.participants.map((participant: any) => participant.id),
    );
    return completed;
  }

  @ApiOperation({ summary: "Soft delete collaborative workout" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiNoContentResponse({ description: "Workout removed" })
  @HttpCode(204)
  @Delete(":id")
  async remove(@Req() req: any, @Param("id") id: string) {
    const workout = await this.workouts.getById(req.user.id, id);
    await this.workouts.remove(req.user.id, id);
    this.websocket.emitWorkoutUpdated(
      id,
      null,
      workout.participants.map((participant: any) => participant.id),
    );
  }

  private async emitWorkoutUpdated(workoutId: string, participantIds?: string[]) {
    const workout = await this.workouts.getSnapshot(workoutId);
    this.websocket.emitWorkoutUpdated(
      workoutId,
      workout,
      participantIds ?? workout?.participants.map((participant) => participant.id) ?? [],
    );
    return workout;
  }
}
