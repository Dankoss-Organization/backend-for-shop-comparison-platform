import { Test, TestingModule } from "@nestjs/testing";
import { AuthService } from "./auth.service";
import { PrismaService } from "../prisma/prisma.service";
import { BetterAuthService } from "./better-auth.service";

describe("AuthService - Session Expiration", () => {
  let authService: AuthService;
  let prismaService: PrismaService;

  const mockUserId = "test-user-id";
  const mockUser = {
    id: mockUserId,
    email: "test@example.com",
    name: "Test User",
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
            },
            session: {
              findUnique: jest.fn(),
              deleteMany: jest.fn(),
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
    it("should return user for a valid non-expired session", async () => {
      (prismaService.session.findUnique as jest.Mock).mockResolvedValue(
        mockSession,
      );
      (prismaService.user.findUnique as jest.Mock).mockResolvedValue(mockUser);

      const result = await authService.getUserBySessionToken(mockSession.token);

      expect(result).toEqual(mockUser);
      expect(prismaService.session.deleteMany).not.toHaveBeenCalled();
    });

    it("should reject and delete an expired session", async () => {
      const expiredSession = {
        ...mockSession,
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
});
