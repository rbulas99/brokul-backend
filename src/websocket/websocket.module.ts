import { forwardRef, Module } from "@nestjs/common";
import { DatabaseModule } from "../database/database.module";
import { WorkoutsModule } from "../workouts/workouts.module";
import { WebsocketGateway } from "./websocket.gateway";

@Module({
  imports: [DatabaseModule, forwardRef(() => WorkoutsModule)],
  providers: [WebsocketGateway],
  exports: [WebsocketGateway],
})
export class WebsocketModule {}
