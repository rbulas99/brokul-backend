import { Controller, Get, Header, Param, ParseUUIDPipe, Query, Req, Res, UseGuards } from "@nestjs/common";
import { Response } from "express";
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from "@nestjs/swagger";
import { JwtGuard } from "../auth/jwt.guard";
import {
  paginationHeaders,
  setPaginationHeaders,
} from "../common/pagination/pagination";
import { DashboardService } from "./dashboard.service";
import { ListDashboardDto } from "./dto/list-dashboard.dto";
import { DashboardItemResponseDto, LiveWorkoutDto } from "./responses/dashboard.response";

@ApiTags("Dashboard")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("dashboard")
export class DashboardController {
  constructor(private readonly dashboard: DashboardService) {}

  @Get("workouts/:id/preview")
  @Header("Cache-Control", "private, no-store")
  @ApiOperation({ summary: "Preview friends' recorded sets in an active workout" })
  @ApiOkResponse({ type: LiveWorkoutDto })
  preview(@Req() req: any, @Param("id", ParseUUIDPipe) id: string) {
    return this.dashboard.preview(req.user.id, id);
  }

  @ApiOperation({ summary: "Today's accepted workout, latest pending invitation or next accepted plan, current week, previous month on day one, team calendar, training profile and activity grouped by workout" })
  @ApiQuery({ name: "page", required: false, type: Number, example: 1 })
  @ApiQuery({ name: "limit", required: false, type: Number, example: 20 })
  @ApiOkResponse({ type: DashboardItemResponseDto, isArray: true })
  @ApiHeader(paginationHeaders[0])
  @ApiHeader(paginationHeaders[1])
  @ApiHeader(paginationHeaders[2])
  @ApiHeader(paginationHeaders[3])
  @Get()
  async list(
    @Req() req: any,
    @Query() query: ListDashboardDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.dashboard.list(req.user.id, query);
    setPaginationHeaders(res, result.meta);
    return result.items;
  }
}
