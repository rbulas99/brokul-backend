import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { ValidationPipe } from "@nestjs/common";
import { join } from "path";
import { AppException } from "./common/errors/app.exception";
import { ErrorCode } from "./common/errors/error-codes";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module";
import { GlobalExceptionFilter } from "./common/errors/global-exception.filter";
import { LanguageService } from "./common/i18n/language.service";
import * as dotenv from "dotenv";
dotenv.config();

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.use(openCors);
  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.useStaticAssets(join(process.cwd(), "public"), { prefix: "/assets/" });
  app.useStaticAssets(join(process.cwd(), "uploads"), {
    prefix: "/uploads/",
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      exceptionFactory: (errors) =>
        new AppException(ErrorCode.VALIDATION_ERROR, 400, {
          fields: errors.map((error) => error.property),
        }),
    }),
  );

  const langService = app.get(LanguageService);
  app.useGlobalFilters(new GlobalExceptionFilter(langService));

  const swaggerConfig = new DocumentBuilder()
    .setTitle("Backend API")
    .setDescription("Training backend API with authentication and exercises")
    .setVersion("0.1.0")
    .addBearerAuth()
    .build();
  const swaggerDocument = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup("docs", app, swaggerDocument);

  const port = process.env.PORT ? parseInt(process.env.PORT) : 3000;
  await app.listen(port);
  const localIp = process.env.LOCAL_IP || "192.168.100.33";
  console.log(`HTTP server listening on http://${localIp}:${port}`);
  console.log(`Swagger docs available at http://${localIp}:${port}/docs`);
}

bootstrap();

function openCors(req: Request, res: Response, next: NextFunction) {
  const origin = req.headers.origin || "*";
  const requestedHeaders = req.headers["access-control-request-headers"];
  const allowedHeaders =
    typeof requestedHeaders === "string"
      ? requestedHeaders
      : "Authorization, Content-Type, Accept, Origin, X-Requested-With";

  res.header("Access-Control-Allow-Origin", origin);
  res.header("Access-Control-Allow-Credentials", "true");
  res.header("Access-Control-Allow-Methods", "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS");
  res.header("Access-Control-Allow-Headers", allowedHeaders);
  res.header("Access-Control-Expose-Headers", "X-Page, X-Limit, X-Total-Count, X-Total-Pages");
  res.header("Access-Control-Allow-Private-Network", "true");
  res.header("Vary", "Origin");

  if (req.method === "OPTIONS") {
    res.sendStatus(204);
    return;
  }

  next();
}
