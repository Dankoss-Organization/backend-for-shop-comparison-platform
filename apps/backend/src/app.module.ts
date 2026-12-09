import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ServeStaticModule } from "@nestjs/serve-static";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { join } from "path";
import { AppController } from "./app.controller";
import { AppService } from "./app.service";
import { PrismaModule } from "./prisma/prisma.module";
import { ConfigModule } from "@nestjs/config";
import { AuthModule } from "./auth/auth.module";
import { ProductsModule } from "./products/products.module";
import { LoggerModule } from "./logger/logger.module";
import { MeilisearchModule } from "./search/meilisearch.module";
import { StoresModule } from "./stores/stores.module";
import { CartOptimizationModule } from "./cart-optimization/cart-optimization.module";
import { CartsModule } from "./carts/carts.module";
import { UsersModule } from "./users/users.module";

const appEnv = process.env.APP_ENV ?? process.env.NODE_ENV;
const envFilePath =
  appEnv === "test"
    ? [".env.test", ".env", "../../.env.test", "../../.env"]
    : [".env", ".env.test", "../../.env", "../../.env.test"];

const parsedThrottleTtl = Number(process.env.THROTTLE_TTL_MS ?? 60_000);
const parsedThrottleLimit = Number(process.env.THROTTLE_LIMIT ?? 100);
const throttleTtl =
  Number.isFinite(parsedThrottleTtl) && parsedThrottleTtl > 0
    ? parsedThrottleTtl
    : 60_000;
const throttleLimit =
  Number.isFinite(parsedThrottleLimit) && parsedThrottleLimit > 0
    ? parsedThrottleLimit
    : 100;

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath,
    }),
    ThrottlerModule.forRoot([
      {
        name: "default",
        ttl: throttleTtl,
        limit: throttleLimit,
      },
    ]),
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), "uploads"),
      serveRoot: "/uploads",
      serveStaticOptions: {
        index: false,
      },
    }),
    PrismaModule,
    AuthModule,
    MeilisearchModule,
    ProductsModule,
    LoggerModule,
    StoresModule,
    CartOptimizationModule,
    CartsModule,
    UsersModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: ThrottlerGuard,
    },
  ],
})
export class AppModule {}
