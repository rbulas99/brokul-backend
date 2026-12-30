import { Body, Controller, Delete, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import { ApiBearerAuth, ApiCreatedResponse, ApiOkResponse, ApiTags } from "@nestjs/swagger";
import { JwtGuard } from "../auth/jwt.guard";
import { DatabaseModule } from "../database/database.module";
import { CreatePlanDto, InviteDto, PlanDateDto, UpdatePlanDto, PlanDto, RespondDto } from "./planned-workouts.dto";
import { PlannedWorkoutsService } from "./planned-workouts.service";

import { WorkoutTemplateExerciseDto, UpdateTemplateExerciseDto } from "../workout-templates/dto/workout-template-exercise.dto";

@ApiTags("Planned workouts")
@ApiBearerAuth()
@UseGuards(JwtGuard)
@Controller(["planned-workout", "planned-training", "planned-workouts"])
class PlannedWorkoutsController {
  constructor(private readonly plans: PlannedWorkoutsService) {}

  @Get()
  @ApiOkResponse({ type: [PlanDto] })
  list(@Req() req: any) {
    return this.plans.upcoming(req.user.id);
  }

  @Post()
  @ApiCreatedResponse({ type: PlanDto })
  create(@Req() req: any, @Body() dto: CreatePlanDto) {
    return this.plans.create(req.user.id, dto);
  }

  @Get("today")
  @ApiOkResponse({ type: [PlanDto] })
  today(@Req() req: any) {
    return this.plans.today(req.user.id);
  }

  @Get("busy-friends")
  @ApiOkResponse({ type: [String] })
  busy(@Req() req: any, @Query() query: PlanDateDto) {
    return this.plans.busyFriends(req.user.id, query.date);
  }

  @Get(":id")
  @ApiOkResponse({ type: PlanDto })
  getById(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
  ) {
    return this.plans.getById(req.user.id, id);
  }

  @Patch(":id")
  @ApiOkResponse({ type: PlanDto })
  update(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: UpdatePlanDto,
  ) {
    return this.plans.update(req.user.id, id, dto);
  }

  @Post(":id/exercises")
  @ApiCreatedResponse({ type: PlanDto })
  addExercise(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: WorkoutTemplateExerciseDto,
  ) {
    return this.plans.addExercise(req.user.id, id, dto);
  }

  @Patch(":id/exercises/:itemId")
  @ApiOkResponse({ type: PlanDto })
  updateExercise(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("itemId", ParseUUIDPipe) itemId: string,
    @Body() dto: UpdateTemplateExerciseDto,
  ) {
    return this.plans.updateExercise(req.user.id, id, itemId, dto);
  }

  @Delete(":id/exercises/:itemId")
  @ApiOkResponse({ type: PlanDto })
  removeExercise(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("itemId", ParseUUIDPipe) itemId: string,
  ) {
    return this.plans.removeExercise(req.user.id, id, itemId);
  }

  @Post(":id/participants")
  @ApiCreatedResponse({ type: PlanDto })
  invite(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Body() dto: InviteDto,
  ) {
    return this.plans.invite(req.user.id, id, dto.participants);
  }

  @Delete(":id/participants/:userId")
  @ApiOkResponse({ type: PlanDto })
  removeMember(
    @Req() req: any,
    @Param("id", ParseUUIDPipe) id: string,
    @Param("userId", ParseUUIDPipe) userId: string,
  ) {
    return this.plans.removeMember(req.user.id, id, userId);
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
