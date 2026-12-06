import { Test, TestingModule } from "@nestjs/testing";
import { UnauthorizedException } from "@nestjs/common";
import { validate } from "class-validator";
import { AuthService, hashSessionToken } from "./auth.service";
import { PrismaService } from "../prisma/prisma.service";
import { BetterAuthService } from "./better-auth.service";
import { SignUpDto } from "./dto/sign-up.dto";
import { ChangePasswordDto } from "./dto/change-password.dto";
import * as bcrypt from "bcrypt";

jest.mock("bcrypt", () => ({
  compare: jest.fn(),
  hash: jest.fn(),
}));

describe("AuthService - Security Endpoints", () => {
  let authService: AuthService;
  let prismaService: PrismaService;

  const mockUserId = "test-user-id";
  const testPassword = "TestPassword123";
  const hashedPassword =
    "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcg7b3XeKeUxWdeS86E36P4/KFm"; // hashed "password"

  const mockUser = {
    id: mockUserId,
    email: "test@example.com",
    name: "Test User",
    image: "/uploads/avatars/test-user-id.png",
    password: hashedPassword,
  };

  const mockSession = {
    id: "session-id-1",
    token: "test-token",
    userId: mockUserId,
    expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    createdAt: new Date(),
    updatedAt: new Date(),
    ipAddress: "192.168.1.1",
    userAgent: "Mozilla/5.0",
  };

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        {
          provide: PrismaService,
          useValue: {
            user: {
              findUnique: jest.fn(),
              update: jest.fn(),
            },
            session: {
              findUnique: jest.fn(),
              findMany: jest.fn(),
              delete: jest.fn(),
              deleteMany: jest.fn(),
              upsert: jest.fn(),
            },
          },
        },
        {
          provide: BetterAuthService,
          useValue: {},
        },
      ],
    }).compile();

    authService = module.get<AuthService>(AuthService);
    prismaService = module.get<PrismaService>(PrismaService);
  });

  describe("getUserBySessionToken", () => {
    it("should look up session by SHA-256 hash and return user for a valid non-expired session", async () => {
      const hashedMockSession = {
        ...mockSession,
        token: hashSessionToken(mockSession.token),
      };
      (prismaService.session.findUnique as jest.Mock).mockResolvedValue(
        hashedMockSession,
      );
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(mockUser);

      const result = await authService.getUserBySessionToken(mockSession.token);

      expect(prismaService.session.findUnique).toHaveBeenCalledWith({
        where: { token: hashSessionToken(mockSession.token) },
      });
      expect(result).toEqual(mockUser);
      expect(prismaService.session.deleteMany).not.toHaveBeenCalled();
    });

    it("should reject and delete an expired session", async () => {
      const expiredSession = {
        ...mockSession,
        token: hashSessionToken(mockSession.token),
        expiresAt: new Date(Date.now() - 1000),
      };
      (prismaService.session.findUnique as jest.Mock).mockResolvedValue(
        expiredSession,
      );
      (prismaService.session.deleteMany as jest.Mock).mockResolvedValue({
        count: 1,
      });

      const result = await authService.getUserBySessionToken(mockSession.token);

      expect(result).toBeNull();
      expect(prismaService.session.deleteMany).toHaveBeenCalledWith({
        where: { id: expiredSession.id },
      });
      expect(prismaService.user.findUnique).not.toHaveBeenCalled();
    });

    it("should return null when session does not exist", async () => {
      (prismaService.session.findUnique as jest.Mock).mockResolvedValue(null);

      const result = await authService.getUserBySessionToken("missing-token");

      expect(result).toBeNull();
    });
  });

  describe("changePassword", () => {
    it("should change password and revoke all other sessions when currentToken is provided", async () => {
      const newPassword = "NewPassword123";
      const currentToken = "active-session-token";
      const updatedUser = { ...mockUser, password: "new-hashed-password" };

      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (prismaService.user.update as jest.Mock).mockResolvedValue(updatedUser);
      (prismaService.session.deleteMany as jest.Mock).mockResolvedValue({
        count: 2,
      });

      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      (bcrypt.hash as jest.Mock).mockResolvedValue("new-hashed-password");

      const result = await authService.changePassword(
        mockUserId,
        "password",
        newPassword,
        currentToken,
      );

      expect(prismaService.user.findUnique).toHaveBeenCalledWith({
        where: { id: mockUserId },
      });
      expect(bcrypt.compare).toHaveBeenCalled();
      expect(bcrypt.hash).toHaveBeenCalledWith(newPassword, 10);
      expect(prismaService.session.deleteMany).toHaveBeenCalledWith({
        where: {
          userId: mockUserId,
          token: { not: hashSessionToken(currentToken) },
        },
      });
      expect(result).toEqual(updatedUser);
    });

    it("should revoke all sessions when currentToken is omitted", async () => {
      const updatedUser = { ...mockUser, password: "new-hashed-password" };

      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (prismaService.user.update as jest.Mock).mockResolvedValue(updatedUser);
      (prismaService.session.deleteMany as jest.Mock).mockResolvedValue({
        count: 3,
      });
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);
      (bcrypt.hash as jest.Mock).mockResolvedValue("new-hashed-password");

      await authService.changePassword(mockUserId, "password", "NewPassword123");

      expect(prismaService.session.deleteMany).toHaveBeenCalledWith({
        where: { userId: mockUserId },
      });
    });

    it("should throw UnauthorizedException when current password is incorrect", async () => {
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (bcrypt.compare as jest.Mock).mockResolvedValue(false);

      await expect(
        authService.changePassword(
          mockUserId,
          "wrongpassword",
          "NewPassword123",
        ),
      ).rejects.toThrow(UnauthorizedException);
    });

    it("should throw UnauthorizedException when user has no password set", async () => {
      const userNoPassword = { ...mockUser, password: null };
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(
        userNoPassword,
      );

      await expect(
        authService.changePassword(mockUserId, "password", "NewPassword123"),
      ).rejects.toThrow(UnauthorizedException);
    });

    it("should throw UnauthorizedException when user does not exist", async () => {
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(null);

      await expect(
        authService.changePassword(mockUserId, "password", "NewPassword123"),
      ).rejects.toThrow(UnauthorizedException);
    });
  });

  describe("authenticateWithEmail", () => {
    it("should return serialized user with avatarUrl and no password", async () => {
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(mockUser);
      (prismaService.session.upsert as jest.Mock).mockResolvedValue(
        mockSession,
      );
      (bcrypt.compare as jest.Mock).mockResolvedValue(true);

      const result = await authService.authenticateWithEmail(
        mockUser.email,
        "password",
      );

      expect(prismaService.user.findUnique).toHaveBeenCalledWith({
        where: { email: mockUser.email },
      });
      expect(prismaService.session.upsert).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { token: expect.any(String) },
          create: expect.objectContaining({
            userId: mockUserId,
            ipAddress: undefined,
            userAgent: undefined,
          }),
        }),
      );
      expect(result.token).toEqual(expect.any(String));
      expect(result.user).toEqual({
        id: mockUserId,
        email: mockUser.email,
        name: mockUser.name,
        avatarUrl: mockUser.image,
      });
      expect((result.user as any).password).toBeUndefined();
    });
  });

  describe("createSessionForToken", () => {
    it("should store only the SHA-256 hash when creating a new session", async () => {
      const tokenHash = hashSessionToken(mockSession.token);
      (prismaService.session.upsert as jest.Mock).mockResolvedValue({
        ...mockSession,
        token: tokenHash,
      });

      const result = await authService.createSessionForToken(
        mockUserId,
        mockSession.token,
        mockSession.ipAddress,
        mockSession.userAgent,
      );

      expect(tokenHash).not.toBe(mockSession.token);
      expect(tokenHash).toMatch(/^[a-f0-9]{64}$/);
      expect(prismaService.session.upsert).toHaveBeenCalledWith({
        where: { token: tokenHash },
        create: {
          token: tokenHash,
          userId: mockUserId,
          expiresAt: expect.any(Date),
          ipAddress: mockSession.ipAddress,
          userAgent: mockSession.userAgent,
        },
        update: {
          expiresAt: expect.any(Date),
          ipAddress: mockSession.ipAddress,
          userAgent: mockSession.userAgent,
          userId: mockUserId,
        },
      });
      expect(result.token).toBe(tokenHash);
    });

    it("should update an existing session using the SHA-256 hash", async () => {
      const tokenHash = hashSessionToken(mockSession.token);
      const updatedSession = {
        ...mockSession,
        token: tokenHash,
        expiresAt: new Date(Date.now() + 60 * 24 * 60 * 60 * 1000),
      };
      (prismaService.session.upsert as jest.Mock).mockResolvedValue(
        updatedSession,
      );

      const result = await authService.createSessionForToken(
        mockUserId,
        mockSession.token,
        mockSession.ipAddress,
        mockSession.userAgent,
      );

      expect(prismaService.session.upsert).toHaveBeenCalledWith({
        where: { token: tokenHash },
        create: {
          token: tokenHash,
          userId: mockUserId,
          expiresAt: expect.any(Date),
          ipAddress: mockSession.ipAddress,
          userAgent: mockSession.userAgent,
        },
        update: {
          expiresAt: expect.any(Date),
          ipAddress: mockSession.ipAddress,
          userAgent: mockSession.userAgent,
          userId: mockUserId,
        },
      });
      expect(result).toEqual(updatedSession);
    });
  });

  describe("getUserSessions", () => {
    it("should return sanitized active sessions with current flag and never expose token", async () => {
      const currentRawToken = "current-session-token";
      const otherRawToken = "other-session-token";
      const dbSessions = [
        {
          id: "session-id-1",
          token: hashSessionToken(currentRawToken),
          createdAt: mockSession.createdAt,
          expiresAt: mockSession.expiresAt,
          ipAddress: "192.168.1.1",
          userAgent: "Chrome",
        },
        {
          id: "session-id-2",
          token: hashSessionToken(otherRawToken),
          createdAt: mockSession.createdAt,
          expiresAt: mockSession.expiresAt,
          ipAddress: "10.0.0.2",
          userAgent: "Firefox",
        },
      ];

      (prismaService.session.findMany as jest.Mock).mockResolvedValue(
        dbSessions,
      );

      const result = await authService.getUserSessions(
        mockUserId,
        currentRawToken,
      );

      expect(prismaService.session.findMany).toHaveBeenCalledWith({
        where: {
          userId: mockUserId,
          expiresAt: { gt: expect.any(Date) },
        },
        select: {
          id: true,
          token: true,
          createdAt: true,
          expiresAt: true,
          ipAddress: true,
          userAgent: true,
        },
        orderBy: { createdAt: "desc" },
      });
      expect(result).toEqual([
        {
          id: "session-id-1",
          createdAt: mockSession.createdAt,
          expiresAt: mockSession.expiresAt,
          ip: "192.168.1.1",
          userAgent: "Chrome",
          current: true,
        },
        {
          id: "session-id-2",
          createdAt: mockSession.createdAt,
          expiresAt: mockSession.expiresAt,
          ip: "10.0.0.2",
          userAgent: "Firefox",
          current: false,
        },
      ]);
      for (const session of result) {
        expect((session as any).token).toBeUndefined();
      }
    });

    it("should return empty array when user has no sessions", async () => {
      (prismaService.session.findMany as jest.Mock).mockResolvedValue([]);

      const result = await authService.getUserSessions(mockUserId);

      expect(result).toEqual([]);
    });
  });

  describe("Password minimum length validation (8+)", () => {
    it("rejects SignUpDto passwords shorter than 8 chars and accepts 8+ chars", async () => {
      const shortDto = Object.assign(new SignUpDto(), {
        email: "user@example.com",
        password: "1234567",
      });
      expect(await validate(shortDto)).not.toHaveLength(0);

      const validDto = Object.assign(new SignUpDto(), {
        email: "user@example.com",
        password: "12345678",
      });
      expect(await validate(validDto)).toHaveLength(0);
    });

    it("rejects ChangePasswordDto newPassword shorter than 8 chars and accepts 8+ chars", async () => {
      const shortDto = Object.assign(new ChangePasswordDto(), {
        currentPassword: "oldpw",
        newPassword: "short77",
      });
      expect(await validate(shortDto)).not.toHaveLength(0);

      const validDto = Object.assign(new ChangePasswordDto(), {
        currentPassword: "oldpw",
        newPassword: "longenough8",
      });
      expect(await validate(validDto)).toHaveLength(0);
    });
  });

  describe("deleteSessionById", () => {
    it("should delete a session by id", async () => {
      (prismaService.session.delete as jest.Mock).mockResolvedValue(
        mockSession,
      );

      const result = await authService.deleteSessionById(mockSession.id);

      expect(prismaService.session.delete).toHaveBeenCalledWith({
        where: { id: mockSession.id },
      });
      expect(result).toEqual(mockSession);
    });

    it("should throw error when session does not exist", async () => {
      const errorMessage = "Session not found";
      (prismaService.session.delete as jest.Mock).mockRejectedValue(
        new Error(errorMessage),
      );

      await expect(
        authService.deleteSessionById("non-existent-id"),
      ).rejects.toThrow(errorMessage);
    });
  });
});