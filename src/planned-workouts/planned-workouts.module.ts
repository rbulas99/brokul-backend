import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { JwtGuard } from "../auth/jwt.guard";
import { DatabaseModule } from "../database/database.module";
import { CreatePlanDto, PlanDto, RespondDto } from "./planned-workouts.dto";
import { PlannedWorkoutsService } from "./planned-workouts.service";

@ApiTags("Planned workouts")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller("planned-workouts")
class PlannedWorkoutsController {
  constructor(private readonly plans: PlannedWorkoutsService) {}

  @Get()
  @ApiOkResponse({ type: [PlanDto] })
  list(@Req() req: any) {
    return this.plans.upcoming(req.user.id);
  }

  @Post()
  create(@Req() req: any, @Body() dto: CreatePlanDto) {
    return this.plans.create(req.user.id, dto);
  }

  @Patch(":id/response")
  @HttpCode(204)
  respond(@Req() req: any, @Param("id", ParseUUIDPipe) id: string, @Body() dto: RespondDto) {
    return this.plans.respond(req.user.id, id, dto.attending);
  }

  @Delete(":id")
  @HttpCode(204)
  cancel(@Req() req: any, @Param("id", ParseUUIDPipe) id: string) {
    return this.plans.cancel(req.user.id, id);
  }
}

@Module({
  imports: [DatabaseModule],
  controllers: [PlannedWorkoutsController],
  providers: [PlannedWorkoutsService],
  exports: [PlannedWorkoutsService],
})
export class PlannedWorkoutsModule {}
