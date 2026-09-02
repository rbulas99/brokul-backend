import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { ValidationPipe } from "@nestjs/common";
import { join } from "path";
import { AppException } from "./common/errors/app.exception";
import { ErrorCode } from "./common/errors/error-codes";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { GlobalExceptionFilter } from "./common/errors/global-exception.filter";
import { LanguageService } from "./common/i18n/language.service";
import * as dotenv from "dotenv";
dotenv.config();

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.use(helmet());
  app.useStaticAssets(join(process.cwd(), "uploads"), {
    prefix: "/uploads/",
  });
  app.enableCors({
    origin: process.env.CORS_ORIGIN || "*",
    exposedHeaders: [
      "X-Page",
      "X-Limit",
      "X-Total-Count",
      "X-Total-Pages",
    ],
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
  console.log(`HTTP server listening on http://localhost:${port}`);
  console.log(`Swagger docs available at http://localhost:${port}/docs`);
}

bootstrap();
