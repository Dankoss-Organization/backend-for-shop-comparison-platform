import { ConfigModule, ConfigService } from "@nestjs/config";
import { PRODUCT_ANALYTICS_QUEUE } from "./product-analytics.constants";
import { PRODUCT_SYNC_QUEUE } from "./product-sync.constants";
import {
  buildQueueModuleImports,
  buildQueueModuleProviders,
  isTestEnvironment,
  resolveQueueRedisOptions,
} from "./queue.module";

describe("QueueModule", () => {
  describe("isTestEnvironment", () => {
    it("returns true only when APP_ENV or fallback NODE_ENV is test", () => {
      expect(isTestEnvironment({ APP_ENV: "test" })).toBe(true);
      expect(isTestEnvironment({ NODE_ENV: "test" })).toBe(true);
      expect(isTestEnvironment({ APP_ENV: "production", NODE_ENV: "test" })).toBe(
        false,
      );
      expect(isTestEnvironment({ NODE_ENV: "production" })).toBe(false);
      expect(isTestEnvironment({ NODE_ENV: "development" })).toBe(false);
      expect(isTestEnvironment({})).toBe(false);
    });
  });

  describe("buildQueueModuleProviders", () => {
    it("registers mock queues in test environment", () => {
      const providers = buildQueueModuleProviders({ NODE_ENV: "test" });
      const tokens = providers.map((p: any) => p?.provide).filter(Boolean);

      expect(tokens).toEqual([
        `BullQueue_${PRODUCT_SYNC_QUEUE}`,
        `BullQueue_${PRODUCT_ANALYTICS_QUEUE}`,
      ]);
    });

    it("does not register mock queues outside test environment even when REDIS_URL is missing", () => {
      const prodProviders = buildQueueModuleProviders({
        NODE_ENV: "production",
      });
      const devProviders = buildQueueModuleProviders({
        NODE_ENV: "development",
      });

      expect(prodProviders.filter((p: any) => p?.provide)).toHaveLength(0);
      expect(devProviders.filter((p: any) => p?.provide)).toHaveLength(0);
    });
  });

  describe("buildQueueModuleImports", () => {
    it("skips BullMQ imports in test environment", () => {
      const imports = buildQueueModuleImports({ NODE_ENV: "test" });
      expect(imports).toEqual([ConfigModule]);
    });

    it("registers BullMQ imports outside test environment even when REDIS_URL is missing", () => {
      const imports = buildQueueModuleImports({ NODE_ENV: "production" });
      // ConfigModule + BullModule.forRootAsync + 2 registered queues
      expect(imports).toHaveLength(4);
    });
  });

  describe("resolveQueueRedisOptions", () => {
    it("throws startup error when REDIS_URL is missing", () => {
      const configMock = {
        get: jest.fn().mockReturnValue(undefined),
      } as unknown as ConfigService;

      expect(() => resolveQueueRedisOptions(configMock)).toThrow(
        "REDIS_URL is not configured",
      );
    });

    it("throws startup error when REDIS_URL is blank", () => {
      const configMock = {
        get: jest.fn().mockReturnValue("   "),
      } as unknown as ConfigService;

      expect(() => resolveQueueRedisOptions(configMock)).toThrow(
        "REDIS_URL is not configured",
      );
    });

    it("returns parsed Redis options when REDIS_URL is provided", () => {
      const configMock = {
        get: jest.fn().mockReturnValue("redis://localhost:6379/2"),
      } as unknown as ConfigService;

      const options = resolveQueueRedisOptions(configMock);
      expect(options).toEqual(
        expect.objectContaining({
          host: "localhost",
          port: 6379,
          db: 2,
        }),
      );
    });
  });
});
