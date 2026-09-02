import { Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module";
import { UsersModule } from "../users/users.module";
import { ExercisesController } from "./exercises.controller";
import { AdminExercisesController } from "./admin-exercises.controller";
import { ExercisesService } from "./exercises.service";

@Module({
  imports: [DatabaseModule, UsersModule],
  controllers: [ExercisesController, AdminExercisesController],
  providers: [ExercisesService],
  exports: [ExercisesService],
})
export class ExercisesModule {}
