import { Controller, Get, Param, Query, Res, UseGuards } from "@nestjs/common";
import { Response } from "express";
import {
  ApiBearerAuth,
  ApiHeader,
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
import { ExercisesService } from "./exercises.service";
import { ListExercisesDto } from "./dto/list-exercises.dto";
import { ExerciseResponseDto } from "./dto/exercise-response.dto";
import { BodyPart } from "./body-part";

@ApiTags("Exercises")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("exercises")
export class ExercisesController {
  constructor(private readonly exercises: ExercisesService) {}

  @ApiOperation({
    summary: "List exercises",
    description:
      "Example: /exercises?search=press&bodyParts=CHEST,SHOULDERS&isBodyweight=false&page=1&limit=20",
  })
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
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: ExerciseResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get()
  async list(@Query() query: ListExercisesDto, @Res({ passthrough: true }) res: Response) {
    const result = await this.exercises.listForUser(query);
    setPaginationHeaders(res, result.meta);
    return result.items.map(toUserResponse);
  }

  @ApiOperation({ summary: "Get exercise by id" })
  @ApiParam({ name: "id", format: "uuid" })
  @ApiOkResponse({ type: ExerciseResponseDto })
  @Get(":id")
  async get(@Param("id") id: string) {
    return toUserResponse(await this.exercises.findForUser(id));
  }
}

export function toUserResponse(exercise: any): ExerciseResponseDto {
  return {
    id: exercise.id,
    namePl: exercise.namePl,
    nameEn: exercise.nameEn,
    descriptionPl: exercise.descriptionPl,
    descriptionEn: exercise.descriptionEn,
    bodyPart: exercise.bodyPart,
    isBodyweight: exercise.isBodyweight,
    isCardio: exercise.isCardio,
    createdAt: exercise.createdAt,
    updatedAt: exercise.updatedAt,
  };
}
