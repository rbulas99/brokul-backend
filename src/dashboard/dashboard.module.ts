import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module";
import { ExercisesModule } from "../exercises/exercises.module";
import { DashboardController } from "./dashboard.controller";
import { DashboardService } from "./dashboard.service";

@Module({
  imports: [DatabaseModule, ExercisesModule],
  controllers: [DashboardController],
  providers: [DashboardService],
})
export class DashboardModule {}
