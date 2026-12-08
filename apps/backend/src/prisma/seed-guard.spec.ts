import {
  assertSafeSeedTarget,
  isSafeLocalOrDockerHost,
} from "../../../../prisma/seed-guard";

describe("prisma/seed-guard", () => {
  describe("isSafeLocalOrDockerHost", () => {
    it("allows localhost, loopback IPs, host.docker.internal, and Docker service names", () => {
      expect(isSafeLocalOrDockerHost("localhost")).toBe(true);
      expect(isSafeLocalOrDockerHost("127.0.0.1")).toBe(true);
      expect(isSafeLocalOrDockerHost("[::1]")).toBe(true);
      expect(isSafeLocalOrDockerHost("host.docker.internal")).toBe(true);
      expect(isSafeLocalOrDockerHost("postgres")).toBe(true);
      expect(isSafeLocalOrDockerHost("postgres-test")).toBe(true);
      expect(isSafeLocalOrDockerHost("db")).toBe(true);
    });

    it("rejects remote domains and non-loopback IPs", () => {
      expect(
        isSafeLocalOrDockerHost("ep-cool-rain-123456.eu-central-1.aws.neon.tech"),
      ).toBe(false);
      expect(isSafeLocalOrDockerHost("db.supabase.co")).toBe(false);
      expect(isSafeLocalOrDockerHost("10.0.0.5")).toBe(false);
      expect(isSafeLocalOrDockerHost("192.168.1.10")).toBe(false);
      expect(isSafeLocalOrDockerHost("")).toBe(false);
    });
  });

  describe("assertSafeSeedTarget", () => {
    const localUrl = "postgresql://postgres:postgres@localhost:5432/shop";
    const dockerUrl = "postgresql://postgres:postgres@postgres:5432/shop";
    const neonUrl =
      "postgresql://user:pass@ep-cool-rain-123456.eu-central-1.aws.neon.tech/neondb?sslmode=require";

    it("allows development/test env with local or Docker DB host", () => {
      expect(() =>
        assertSafeSeedTarget(localUrl, { NODE_ENV: "development" }),
      ).not.toThrow();
      expect(() =>
        assertSafeSeedTarget(localUrl, { APP_ENV: "test" }),
      ).not.toThrow();
      expect(() =>
        assertSafeSeedTarget(dockerUrl, { APP_ENV: "development" }),
      ).not.toThrow();
    });

    it("refuses to run when APP_ENV/NODE_ENV is production or unset", () => {
      expect(() =>
        assertSafeSeedTarget(localUrl, { NODE_ENV: "production" }),
      ).toThrow(/Refusing to run destructive seed.*production/);

      expect(() =>
        assertSafeSeedTarget(localUrl, { APP_ENV: "staging" }),
      ).toThrow(/Refusing to run destructive seed.*staging/);

      expect(() => assertSafeSeedTarget(localUrl, {})).toThrow(
        /Refusing to run destructive seed.*unset/,
      );
    });

    it("refuses to run against remote DB host (e.g. Neon) even in development", () => {
      expect(() =>
        assertSafeSeedTarget(neonUrl, { NODE_ENV: "development" }),
      ).toThrow(
        /Refusing to run destructive seed against remote database host "ep-cool-rain-123456\.eu-central-1\.aws\.neon\.tech"/,
      );
    });

    it("allows remote DB or non-dev env only when SEED_ALLOW_REMOTE=true is explicitly set", () => {
      expect(() =>
        assertSafeSeedTarget(neonUrl, {
          NODE_ENV: "production",
          SEED_ALLOW_REMOTE: "true",
        }),
      ).not.toThrow();
    });
  });
});
