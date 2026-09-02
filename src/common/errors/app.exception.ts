import { HttpException, HttpStatus } from "@nestjs/common";
import { ErrorCode } from "./error-codes";

export class AppException extends HttpException {
  public code: ErrorCode;
  public meta?: any;

  constructor(code: ErrorCode, status = HttpStatus.BAD_REQUEST, meta?: any) {
    super({ code }, status);
    this.code = code;
    this.meta = meta;
  }
}
