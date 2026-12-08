import * as dotenv from "dotenv";
dotenv.config();
import { NestFactory } from "@nestjs/core";
import { ValidationPipe } from "@nestjs/common";
import { WINSTON_MODULE_NEST_PROVIDER } from "nest-winston";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { AppModule } from "./app.module";
import { ApiDocumentationService } from "./shared/api-documentation.service";
import {
  buildHelmetOptions,
  isProductionEnvironment,
  resolveCorsOrigins,
} from "./shared/security.config";
import { AuthGuard } from "./auth/guards/auth.guard";
import { RolesGuard } from "./auth/guards/roles.guard";

async function bootstrap() {
  const isProd = isProductionEnvironment();
  const corsOrigins = resolveCorsOrigins();
  const swaggerEnabled = !isProd || process.env.ENABLE_SWAGGER === "true";

  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
  });

  app.useLogger(app.get(WINSTON_MODULE_NEST_PROVIDER));

  app.use(helmet(buildHelmetOptions(swaggerEnabled)));

  if (swaggerEnabled) {
    ApiDocumentationService.configure(app);
  }

  app.use(cookieParser());

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  // Register global guards from DI so they can use providers
  const authGuard = app.get(AuthGuard);
  const rolesGuard = app.get(RolesGuard);
  app.useGlobalGuards(authGuard, rolesGuard);

  await app.listen(process.env.PORT ?? process.env.port ?? 3000);
}
bootstrap();
