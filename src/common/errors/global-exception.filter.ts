import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
} from "@nestjs/common";
import { Request, Response } from "express";
import { LanguageService } from "../i18n/language.service";
import { AppException } from "./app.exception";

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  constructor(private readonly lang: LanguageService) {}

  catch(exception: any, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<Request>();
    const res = ctx.getResponse<Response>();

    const lang = this.lang.detect(req.headers["accept-language"]);

    if (exception instanceof AppException) {
      const message = this.lang.t(exception.code, lang);
      const status = exception.getStatus();
      const body: any = { error: { code: exception.code, message } };
      if (exception.meta?.fields) body.error.fields = exception.meta.fields;
      return res.status(status).json(body);
    }

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const payload: any = exception.getResponse();
      const code = payload?.code || "INTERNAL_ERROR";
      const message = this.lang.t(code, lang);
      return res.status(status).json({ error: { code, message } });
    }

    // Fallback
    console.error(exception);
    const message = this.lang.t("INTERNAL_ERROR", lang);
    return res
      .status(HttpStatus.INTERNAL_SERVER_ERROR)
      .json({ error: { code: "INTERNAL_ERROR", message } });
  }
}
