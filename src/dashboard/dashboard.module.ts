import { PlannedWorkoutsModule } from "../planned-workouts/planned-workouts.module";
import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module";
import { ExercisesModule } from "../exercises/exercises.module";
import { DashboardController } from "./dashboard.controller";
import { DashboardService } from "./dashboard.service";

@Module({
  imports: [DatabaseModule, ExercisesModule, PlannedWorkoutsModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
