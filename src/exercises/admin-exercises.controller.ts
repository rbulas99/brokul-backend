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
import { JwtGuard } from "../auth/jwt.guard";
import { AdminGuard } from "../common/guards/admin.guard";
import {
  paginationHeaders,
  setPaginationHeaders,
} from "../common/pagination/pagination";
import { BodyPart } from "./body-part";
import { ExercisesService } from "./exercises.service";
import { AdminListExercisesDto } from "./dto/list-exercises.dto";
import { CreateExerciseDto } from "./dto/create-exercise.dto";
import { UpdateExerciseDto } from "./dto/update-exercise.dto";
import { AdminExerciseResponseDto } from "./dto/exercise-response.dto";

@ApiTags("Admin - Exercises")
@ApiBearerAuth()
@UseGuards(JwtGuard, AdminGuard)
@Controller("admin/exercises")
export class AdminExercisesController {
  constructor(private readonly exercises: ExercisesService) {}

  @ApiOperation({ summary: "List exercises as admin" })
  @ApiQuery({ name: "search", required: false, type: String })
  @ApiQuery({
    name: "bodyParts",
    required: false,
    enum: BodyPart,
    isArray: true,
    style: "form",
    explode: false,
    description: "Comma-separated body parts, for example CHEST,SHOULDERS",
  })
  @ApiQuery({ name: "isBodyweight", required: false, type: Boolean })
  @ApiQuery({ name: "isCardio", required: false, type: Boolean })
  @ApiQuery({ name: "includeRemoved", required: false, type: Boolean })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: AdminExerciseResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get()
  async list(
    @Query() query: AdminListExercisesDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.exercises.listForAdmin(query);
    setPaginationHeaders(res, result.meta);
    return result.items.map(toAdminResponse);
  }

  @ApiOperation({ summary: "Get exercise by id as admin" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: AdminExerciseResponseDto })
  @Get(":id")
  async get(@Param("id") id: string) {
    return toAdminResponse(await this.exercises.findForAdmin(id));
  }

  @ApiOperation({ summary: "Create exercise" })
  @ApiCreatedResponse({ type: AdminExerciseResponseDto })
  @Post()
  async create(@Body() dto: CreateExerciseDto) {
    return toAdminResponse(await this.exercises.create(dto));
  }

  @ApiOperation({ summary: "Update exercise" })
  @ApiOkResponse({ type: AdminExerciseResponseDto })
  @Patch(":id")
  async update(@Param("id") id: string, @Body() dto: UpdateExerciseDto) {
    return toAdminResponse(await this.exercises.update(id, dto));
  }

  @ApiOperation({ summary: "Soft delete exercise" })
  @ApiNoContentResponse({ description: "Exercise soft deleted" })
  @HttpCode(204)
  @Delete(":id")
  async remove(@Param("id") id: string) {
    await this.exercises.remove(id);
  }

  @ApiOperation({ summary: "Restore soft deleted exercise" })
  @ApiOkResponse({ type: AdminExerciseResponseDto })
  @Post(":id/restore")
  async restore(@Param("id") id: string) {
    return toAdminResponse(await this.exercises.restore(id));
  }
}

function toAdminResponse(exercise: any): AdminExerciseResponseDto {
  return {
    id: exercise.id,
    namePl: exercise.namePl,
    nameEn: exercise.nameEn,
    descriptionPl: exercise.descriptionPl,
    descriptionEn: exercise.descriptionEn,
    bodyPart: exercise.bodyPart,
    isBodyweight: exercise.isBodyweight,
    isCardio: exercise.isCardio,
    allowWeightIncrement: exercise.allowWeightIncrement,
    createdAt: exercise.createdAt,
    updatedAt: exercise.updatedAt,
    isRemoved: exercise.isRemoved,
    removedAt: exercise.removedAt,
  };
}
