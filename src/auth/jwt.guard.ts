import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Request } from "express";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";

@Injectable()
export class JwtGuard implements CanActivate {
  private jwt: JwtService;
  constructor() {
    this.jwt = new JwtService({
      secret: process.env.JWT_ACCESS_SECRET || "access-secret",
    });
  }

  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<Request>();
    const auth = req.headers["authorization"];
    if (!auth) throw new AppException(ErrorCode.AUTH_TOKEN_MISSING, 401);
    const parts = auth.split(" ");
    if (parts.length !== 2 || parts[0] !== "Bearer")
      throw new AppException(ErrorCode.AUTH_TOKEN_INVALID, 401);
    try {
      const payload = this.jwt.verify(parts[1]);
      (req as any).user = { id: payload.sub };
      return true;
    } catch (err: any) {
      throw new AppException(ErrorCode.AUTH_TOKEN_INVALID, 401);
    }
  }
}
