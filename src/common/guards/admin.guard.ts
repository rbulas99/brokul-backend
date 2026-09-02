import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { ErrorCode } from "../errors/error-codes";
import { AppException } from "../errors/app.exception";
import { UsersService } from "../../users/users.service";

@Injectable()
export class AdminGuard implements CanActivate {
  constructor(private readonly users: UsersService) {}

  async canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<any>();
    const userId = req.user?.id;
    if (!userId) throw new AppException(ErrorCode.AUTH_UNAUTHORIZED, 401);

    const user = await this.users.findById(userId);
    if (!user?.isAdmin) throw new AppException(ErrorCode.AUTH_FORBIDDEN, 403);

    return true;
  }
}
