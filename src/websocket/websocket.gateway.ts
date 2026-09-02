import {
  WebSocketGateway,
  OnGatewayConnection,
  WebSocketServer,
  OnGatewayDisconnect,
  SubscribeMessage,
  MessageBody,
} from "@nestjs/websockets";
import { Server, Socket } from "socket.io";
import { JwtService } from "@nestjs/jwt";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";

@WebSocketGateway({ cors: { origin: process.env.CORS_ORIGIN || "*" } })
export class WebsocketGateway
  implements OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server: Server;

  private jwt = new JwtService({
    secret: process.env.JWT_ACCESS_SECRET || "access-secret",
  });

  handleConnection(client: Socket) {
    try {
      const token = client.handshake?.auth?.token;
      if (!token) throw new AppException(ErrorCode.AUTH_TOKEN_MISSING, 401);
      const payload: any = this.jwt.verify(token);
      (client as any).user = { id: payload.sub };
    } catch (err) {
      client.disconnect(true);
    }
  }

  handleDisconnect(client: Socket) {
    // clean up if needed
  }

  @SubscribeMessage("ping")
  onPing(client: Socket, payload: any) {
    if (!(client as any).user) {
      client.emit("error", { code: ErrorCode.AUTH_UNAUTHORIZED });
      return;
    }
    client.emit("pong", { ok: true });
  }
}
