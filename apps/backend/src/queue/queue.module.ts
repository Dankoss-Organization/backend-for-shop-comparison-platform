import { BullModule } from "@nestjs/bullmq";
import { Module } from "@nestjs/common";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { PRODUCT_ANALYTICS_QUEUE } from "./product-analytics.constants";
import { ProductAnalyticsQueueService } from "./product-analytics-queue.service";
import { PRODUCT_SYNC_QUEUE } from "./product-sync.constants";
import { ProductSyncQueueService } from "./product-sync-queue.service";
import { buildRedisOptionsFromUrl } from "./queue.connection";

const makeMockQueue = () => ({
  add: async () => ({ id: `mock-${Date.now()}` }),
  getJob: async () => null,
  getClient: () => null,
});

export function isTestEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const appEnv = (env.APP_ENV ?? env.NODE_ENV ?? "").trim().toLowerCase();
  return appEnv === "test";
}

export function resolveQueueRedisOptions(config: ConfigService) {
  const redisUrl = config.get<string>("REDIS_URL")?.trim();
  if (!redisUrl) {
    throw new Error(
      "REDIS_URL is not configured. Refusing to start without a Redis connection.",
    );
  }

  return buildRedisOptionsFromUrl(redisUrl);
}

export function buildQueueModuleImports(env: NodeJS.ProcessEnv = process.env) {
  const imports: any[] = [ConfigModule];

  // Only skip BullMQ setup in test environments; non-test environments require Redis.
  if (!isTestEnvironment(env)) {
    imports.push(
      BullModule.forRootAsync({
        imports: [ConfigModule],
        useFactory: (config: ConfigService) => ({
          connection: resolveQueueRedisOptions(config),
        }),
        inject: [ConfigService],
      }),
    );

    imports.push(
      BullModule.registerQueue({
        name: PRODUCT_SYNC_QUEUE,
      }),
    );

    imports.push(
      BullModule.registerQueue({
        name: PRODUCT_ANALYTICS_QUEUE,
      }),
    );
  }

  return imports;
}

export function buildQueueModuleProviders(
  env: NodeJS.ProcessEnv = process.env,
) {
  const providers: any[] = [
    ProductSyncQueueService,
    ProductAnalyticsQueueService,
  ];

  // Mock queues are strictly restricted to test environments.
  if (isTestEnvironment(env)) {
    providers.push({
      provide: `BullQueue_${PRODUCT_SYNC_QUEUE}`,
      useValue: makeMockQueue(),
    });
    providers.push({
      provide: `BullQueue_${PRODUCT_ANALYTICS_QUEUE}`,
      useValue: makeMockQueue(),
    });
  }

  return providers;
}

@Module({
  imports: buildQueueModuleImports(),
  providers: buildQueueModuleProviders(),
  exports: [ProductSyncQueueService, ProductAnalyticsQueueService],
})
export class QueueModule {}
