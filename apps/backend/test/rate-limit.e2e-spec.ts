import { INestApplication, UnauthorizedException } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { Test, TestingModule } from "@nestjs/testing";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import helmet from "helmet";
import request from "supertest";
import { AuthController } from "../src/auth/auth.controller";
import { AuthService } from "../src/auth/auth.service";
import { JwtAuthGuard } from "../src/auth/guards/jwt-auth.guard";
import { buildHelmetOptions, resolveCorsOrigins } from "../src/shared/security.config";

describe("Security Headers, CORS & Rate Limiting (e2e)", () => {
  let app: INestApplication;

  beforeAll(async () => {
    const mockAuthService: Partial<AuthService> = {
      authenticateWithEmail: jest
        .fn()
        .mockRejectedValue(new UnauthorizedException("Invalid credentials")),
    };

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        ThrottlerModule.forRoot([
          {
            name: "default",
            ttl: 60_000,
            limit: 100,
          },
        ]),
      ],
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: mockAuthService },
        JwtAuthGuard,
        {
          provide: APP_GUARD,
          useClass: ThrottlerGuard,
        },
      ],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.use(helmet(buildHelmetOptions(true)));
    app.enableCors({
      origin: resolveCorsOrigins({
        NODE_ENV: "production",
        CLIENT_URL: "https://shop.example.com,https://admin.example.com",
      }),
      credentials: true,
    });
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("applies Helmet security headers and strict multi-origin CORS", async () => {
    const allowedRes = await request(app.getHttpServer())
      .post("/auth/signin")
      .set("Origin", "https://admin.example.com")
      .send({ email: "test@example.com", password: "wrongpassword" });

    expect(allowedRes.status).toBe(401);
    expect(allowedRes.headers["x-content-type-options"]).toBe("nosniff");
    expect(allowedRes.headers["content-security-policy"]).toContain(
      "default-src 'self'",
    );
    expect(allowedRes.headers["access-control-allow-origin"]).toBe(
      "https://admin.example.com",
    );

    const blockedRes = await request(app.getHttpServer())
      .post("/auth/signin")
      .set("Origin", "https://evil.example.com")
      .send({ email: "test@example.com", password: "wrongpassword" });

    expect(blockedRes.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("returns 429 Too Many Requests after exceeding /auth/signin rate limit (5/min)", async () => {
    // Previous test already sent 2 requests to POST /auth/signin from the same IP;
    // send 3 more to reach the limit of 5, then the next request must return 429.
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app.getHttpServer())
        .post("/auth/signin")
        .send({ email: "brute@example.com", password: "wrongpassword" });
      expect(res.status).toBe(401);
    }

    const throttledRes = await request(app.getHttpServer())
      .post("/auth/signin")
      .send({ email: "brute@example.com", password: "wrongpassword" });

    expect(throttledRes.status).toBe(429);
  });
});
