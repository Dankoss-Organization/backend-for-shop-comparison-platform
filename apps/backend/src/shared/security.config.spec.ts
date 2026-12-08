import {
  buildHelmetOptions,
  DEFAULT_DEV_CORS_ORIGINS,
  isProductionEnvironment,
  resolveCorsOrigins,
} from "./security.config";

describe("security.config", () => {
  describe("isProductionEnvironment", () => {
    it("detects production via APP_ENV or NODE_ENV", () => {
      expect(isProductionEnvironment({ APP_ENV: "production" })).toBe(true);
      expect(isProductionEnvironment({ NODE_ENV: "production" })).toBe(true);
      expect(
        isProductionEnvironment({
          APP_ENV: "development",
          NODE_ENV: "production",
        }),
      ).toBe(false);
      expect(isProductionEnvironment({ NODE_ENV: "test" })).toBe(false);
    });
  });

  describe("resolveCorsOrigins", () => {
    it("throws on startup in production when CLIENT_URL is missing or blank", () => {
      expect(() =>
        resolveCorsOrigins({ NODE_ENV: "production" }),
      ).toThrow("CLIENT_URL must be configured in production");

      expect(() =>
        resolveCorsOrigins({ APP_ENV: "production", CLIENT_URL: "  ,  " }),
      ).toThrow("CLIENT_URL must be configured in production");
    });

    it("throws on startup in production when CLIENT_URL contains wildcard '*'", () => {
      expect(() =>
        resolveCorsOrigins({ NODE_ENV: "production", CLIENT_URL: "*" }),
      ).toThrow('Wildcard CORS origin "*" is not allowed in production');

      expect(() =>
        resolveCorsOrigins({
          NODE_ENV: "production",
          CLIENT_URL: "https://shop.example.com, *",
        }),
      ).toThrow('Wildcard CORS origin "*" is not allowed in production');
    });

    it("parses comma-separated multiple origins cleanly", () => {
      expect(
        resolveCorsOrigins({
          NODE_ENV: "production",
          CLIENT_URL:
            " https://shop.example.com , https://admin.example.com, ",
        }),
      ).toEqual(["https://shop.example.com", "https://admin.example.com"]);
    });

    it("falls back to explicit localhost origin (never '*') outside production", () => {
      expect(resolveCorsOrigins({ NODE_ENV: "development" })).toEqual(
        DEFAULT_DEV_CORS_ORIGINS,
      );
      expect(resolveCorsOrigins({})).toEqual(DEFAULT_DEV_CORS_ORIGINS);
    });
  });

  describe("buildHelmetOptions", () => {
    it("returns Swagger-compatible CSP when Swagger is enabled", () => {
      const options = buildHelmetOptions(true);
      expect(options.contentSecurityPolicy).toEqual(
        expect.objectContaining({
          directives: expect.objectContaining({
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
          }),
        }),
      );
    });

    it("enforces strict default CSP when Swagger is disabled (production)", () => {
      const options = buildHelmetOptions(false);
      expect(options.contentSecurityPolicy).toBe(true);
    });
  });
});
