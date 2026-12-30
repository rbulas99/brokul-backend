import { NotificationsController, NotificationsService } from "./notifications/notifications";
import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AuthModule } from "./auth/auth.module";
import { UsersModule } from "./users/users.module";
import { DatabaseModule } from "./database/database.module";
import { EmailModule } from "./email/email.module";
import { WebsocketModule } from "./websocket/websocket.module";
import { CommonModule } from "./common/common.module";
import { HealthController } from "./health/health.controller";
import { ExercisesModule } from "./exercises/exercises.module";
import { FriendsModule } from "./friends/friends.module";
import { ProfileModule } from "./profile/profile.module";
import { WorkoutsModule } from "./workouts/workouts.module";
import { WorkoutTemplatesModule } from "./workout-templates/workout-templates.module";
import { DashboardModule } from "./dashboard/dashboard.module";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    CommonModule,
    DatabaseModule,
    UsersModule,
    EmailModule,
    AuthModule,
    WebsocketModule,
    ExercisesModule,
    FriendsModule,
    ProfileModule,
    WorkoutsModule,
    WorkoutTemplatesModule,
    DashboardModule,
  ],
  providers: [NotificationsService],
  controllers: [HealthController, NotificationsController],
})
export class AppModule {}
