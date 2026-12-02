import { ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { JwtAuthGuard } from "./jwt-auth.guard";
import { AuthService } from "../auth.service";

function createHttpContext(req: Record<string, any>): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => req,
    }),
  } as unknown as ExecutionContext;
}

describe("JwtAuthGuard", () => {
  let guard: JwtAuthGuard;
  let authServiceMock: {
    getUserBySessionToken: jest.Mock;
    validateTokenAndGetUser: jest.Mock;
  };

  beforeEach(() => {
    authServiceMock = {
      getUserBySessionToken: jest.fn(),
      validateTokenAndGetUser: jest.fn(),
    };
    guard = new JwtAuthGuard(authServiceMock as unknown as AuthService);
  });

  it("throws UnauthorizedException when token is missing (no DEV_USER_ID fallback)", async () => {
    const req: Record<string, any> = { headers: {}, cookies: {} };

    await expect(guard.canActivate(createHttpContext(req))).rejects.toThrow(
      UnauthorizedException,
    );
    expect(req.user).toBeUndefined();
    expect(authServiceMock.getUserBySessionToken).not.toHaveBeenCalled();
    expect(authServiceMock.validateTokenAndGetUser).not.toHaveBeenCalled();
  });

  it("throws UnauthorizedException when token is invalid or expired", async () => {
    const req: Record<string, any> = {
      headers: { authorization: "Bearer invalid-token" },
    };
    authServiceMock.getUserBySessionToken.mockResolvedValue(null);
    authServiceMock.validateTokenAndGetUser.mockResolvedValue(null);

    await expect(guard.canActivate(createHttpContext(req))).rejects.toThrow(
      UnauthorizedException,
    );
    expect(req.user).toBeUndefined();
  });

  it("attaches user and returns true for a valid Bearer session token", async () => {
    const user = { id: "user-1", email: "user@example.com" };
    const req: Record<string, any> = {
      headers: { authorization: "Bearer valid-session-token" },
    };
    authServiceMock.getUserBySessionToken.mockResolvedValue(user);

    const allowed = await guard.canActivate(createHttpContext(req));

    expect(allowed).toBe(true);
    expect(req.user).toEqual(user);
    expect(authServiceMock.validateTokenAndGetUser).not.toHaveBeenCalled();
  });

  it("supports valid token from auth_token cookie", async () => {
    const user = { id: "user-2", email: "cookie@example.com" };
    const req: Record<string, any> = {
      headers: {},
      cookies: { auth_token: "cookie-session-token" },
    };
    authServiceMock.getUserBySessionToken.mockResolvedValue(user);

    const allowed = await guard.canActivate(createHttpContext(req));

    expect(allowed).toBe(true);
    expect(req.user).toEqual(user);
  });
});
