import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  ParseArrayPipe,
  Post,
  Put,
  ParseUUIDPipe,
  Query,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { Response } from "express";
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { JwtGuard } from "../auth/jwt.guard";
import {
  paginationHeaders,
  setPaginationHeaders,
} from "../common/pagination/pagination";
import { TemplateFromWorkoutDto } from "./dto/template-from-workout.dto";
import { CreateWorkoutTemplateDto } from "./dto/create-workout-template.dto";
import { ListWorkoutTemplatesDto } from "./dto/list-workout-templates.dto";
import { MoveTemplateExerciseDto } from "./dto/move-template-exercise.dto";
import { UpdateWorkoutTemplateDto } from "./dto/update-workout-template.dto";
import { UpdateTemplateExerciseDto, WorkoutTemplateExerciseDto } from "./dto/workout-template-exercise.dto";
import {
  TemplateFriendResponseDto,
  WorkoutTemplateExerciseResponseDto,
  WorkoutTemplateListItemResponseDto,
  WorkoutTemplateResponseDto,
} from "./responses/workout-template.response";
import { WorkoutTemplatesService } from "./workout-templates.service";

@ApiTags("Workout templates")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("workout-templates")
export class WorkoutTemplatesController {
  constructor(private readonly templates: WorkoutTemplatesService) {}

  @ApiOperation({ summary: "List current user's workout templates" })
  @ApiQuery({ name: "search", required: false, type: String })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: WorkoutTemplateListItemResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get()
  async list(
    @Req() req: any,
    @Query() query: ListWorkoutTemplatesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.templates.list(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }

  @ApiOperation({ summary: "Create workout template" })
  @ApiCreatedResponse({ type: WorkoutTemplateResponseDto })
  @Post()
  async create(@Req() req: any, @Body() dto: CreateWorkoutTemplateDto) {
    return this.templates.create(req.user.id, dto);
  }

  @ApiOperation({ summary: "Save your workout or a friend's completed workout as a private template" })
  @ApiCreatedResponse({ type: WorkoutTemplateResponseDto })
  @Post("from-workout")
  fromWorkout(@Req() req: any, @Body() dto: TemplateFromWorkoutDto) {
    return this.templates.fromWorkout(req.user.id, dto);
  }

  @ApiOperation({ summary: "Get workout template details" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: WorkoutTemplateResponseDto })
  @Get(":id")
  async get(@Req() req: any, @Param("id") id: string) {
    return this.templates.getById(req.user.id, id);
  }

  @ApiOperation({ summary: "List friends and their access to an owned template" })
  @ApiOkResponse({ type: TemplateFriendResponseDto, isArray: true })
  @Get(":id/shares")
  listShares(@Req() req: any, @Param("id", ParseUUIDPipe) id: string) {
    return this.templates.listShares(req.user.id, id);
  }

  @ApiOperation({ summary: "Share a workout template with a friend" })
  @ApiNoContentResponse()
  @HttpCode(204)
  @Put(":id/shares/:friendId")
  share(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("friendId", ParseUUIDPipe) friendId: string,
  ) {
    return this.templates.setShare(req.user.id, id, friendId, true);
  }

  @ApiOperation({ summary: "Revoke a friend's access to a workout template" })
  @ApiNoContentResponse()
  @HttpCode(204)
  @Delete(":id/shares/:friendId")
  unshare(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("friendId", ParseUUIDPipe) friendId: string,
  ) {
    return this.templates.setShare(req.user.id, id, friendId, false);
  }

  @ApiOperation({ summary: "Update workout template" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: WorkoutTemplateResponseDto })
  @Patch(":id")
  async update(
    @Req() req: any,
    @Param("id") id: string,
    @Body() dto: UpdateWorkoutTemplateDto,
  ) {
    return this.templates.update(req.user.id, id, dto);
  }

  @ApiOperation({ summary: "Delete workout template" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiNoContentResponse({ description: "Workout template deleted" })
  @HttpCode(204)
  @Delete(":id")
  async remove(@Req() req: any, @Param("id") id: string) {
    await this.templates.remove(req.user.id, id);
  }

  @ApiOperation({ summary: "Add exercises to workout template" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiBody({ type: WorkoutTemplateExerciseDto, isArray: true })
  @ApiCreatedResponse({ type: WorkoutTemplateExerciseResponseDto, isArray: true })
  @Post(":id/exercises")
  async addExercise(
    @Req() req: any,
    @Param("id") id: string,
    @Body(new ParseArrayPipe({ items: WorkoutTemplateExerciseDto }))
    dto: WorkoutTemplateExerciseDto[],
  ) {
    return this.templates.addExercises(req.user.id, id, dto);
  }

  @ApiOperation({ summary: "Change exercise or set count in a workout template" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiParam({ name: "templateExerciseId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutTemplateExerciseResponseDto })
  @Patch(":id/exercises/:templateExerciseId")
  async updateExercise(
    @Req() req: any,
    @Param("id") id: string,
    @Param("templateExerciseId") templateExerciseId: string,
    @Body() dto: UpdateTemplateExerciseDto,
  ) {
    return this.templates.updateExercise(
      req.user.id,
      id,
      templateExerciseId,
      dto.exerciseId,
      dto.setsCount,
    );
  }

  @ApiOperation({ summary: "Move workout template exercise to another position" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiParam({ name: "templateExerciseId", format: "uuid" })
  @ApiOkResponse({ type: WorkoutTemplateExerciseResponseDto, isArray: true })
  @Patch(":id/exercises/:templateExerciseId/position")
  async moveExercise(
    @Req() req: any,
    @Param("id") id: string,
    @Param("templateExerciseId") templateExerciseId: string,
    @Body() dto: MoveTemplateExerciseDto,
  ) {
    return this.templates.moveExercise(
      req.user.id,
      id,
      templateExerciseId,
      dto.position,
    );
  }

  @ApiOperation({ summary: "Remove exercise from workout template" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiParam({ name: "templateExerciseId", format: "uuid" })
  @ApiNoContentResponse({ description: "Workout template exercise removed" })
  @HttpCode(204)
  @Delete(":id/exercises/:templateExerciseId")
  async removeExercise(
    @Req() req: any,
    @Param("id") id: string,
    @Param("templateExerciseId") templateExerciseId: string,
  ) {
    await this.templates.removeExercise(req.user.id, id, templateExerciseId);
  }
}
