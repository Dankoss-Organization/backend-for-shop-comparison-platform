import {
  Injectable,
  ConflictException,
  UnauthorizedException,
} from "@nestjs/common";
import { PrismaService } from "../prisma/prisma.service";
import { BetterAuthService } from "./better-auth.service";
import * as bcrypt from "bcrypt";
import { createHash, randomBytes } from "crypto";

const DEFAULT_SESSION_TTL_DAYS = Number(process.env.SESSION_TTL_DAYS ?? 30);

export interface SanitizedUserSession {
  id: string;
  createdAt: Date;
  expiresAt: Date;
  ip: string | null;
  userAgent: string | null;
  current: boolean;
}

export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

@Injectable()
export class AuthService {
  private readonly providerId =
    process.env.BETTER_AUTH_PROVIDER_ID || "better-auth";

  constructor(
    private readonly prisma: PrismaService,
    private readonly betterAuth: BetterAuthService,
  ) {}

  private serializeUser(user: any) {
    if (!user) return null;
    const { password, image, ...rest } = user;
    return {
      ...rest,
      avatarUrl: image ?? null,
    };
  }

  /**
   * Validate a bearer token and return a `User` record, creating one if needed.
   * Returns null when token is invalid.
   */
  async validateTokenAndGetUser(token?: string) {
    const payload = await this.betterAuth.validateToken(token);
    if (!payload) return null;

    // If payload contains email, prefer lookup by email
    const email = (payload as any).email as string | undefined;
    const accountId = (payload as any).id as string | undefined;

    if (email) {
      const existing = await this.prisma.user.findUnique({ where: { email } });
      if (existing) return existing;
    }

    if (accountId) {
      const account = await this.prisma.account.findFirst({
        where: { accountId, providerId: this.providerId },
      });
      if (account) {
        const user = await this.prisma.user.findUnique({
          where: { id: account.userId },
        });
        if (user) return user;
      }
    }

    // Create a new user when we have at least an account id or email
    const emailForNew =
      email ?? (accountId ? `${accountId}@${this.providerId}.local` : null);
    if (!emailForNew) return null;

    const name = (payload as any).name ?? "";

    const user = await this.prisma.user.create({
      data: {
        email: emailForNew,
        name: name || emailForNew,
      },
    });

    if (accountId) {
      await this.prisma.account.create({
        data: {
          accountId,
          providerId: this.providerId,
          userId: user.id,
        },
      });
    }

    return user;
  }

  /** Create or update a session record storing only the SHA-256 hash of the token */
  async createSessionForToken(
    userId: string,
    token: string,
    ipAddress?: string,
    userAgent?: string,
    expiresAt?: Date,
  ) {
    const tokenHash = hashSessionToken(token);
    const ttl =
      expiresAt ??
      new Date(Date.now() + DEFAULT_SESSION_TTL_DAYS * 24 * 60 * 60 * 1000);
    return this.prisma.session.upsert({
      where: { token: tokenHash },
      create: {
        token: tokenHash,
        userId,
        expiresAt: ttl,
        ipAddress,
        userAgent,
      },
      update: {
        expiresAt: ttl,
        ipAddress,
        userAgent,
        userId,
      },
    });
  }

  /** Revoke session by token (comparing SHA-256 hash) */
  async revokeSession(token: string) {
    const tokenHash = hashSessionToken(token);
    return this.prisma.session.deleteMany({ where: { token: tokenHash } });
  }

  /** Find a user by active (non-expired) session token (comparing SHA-256 hash) */
  async getUserBySessionToken(token: string) {
    const tokenHash = hashSessionToken(token);
    const session = await this.prisma.session.findUnique({
      where: { token: tokenHash },
    });
    if (!session) return null;

    if (!session.expiresAt || session.expiresAt.getTime() <= Date.now()) {
      await this.prisma.session.deleteMany({ where: { id: session.id } });
      return null;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: session.userId },
    });
    return user;
  }

  /** Register a new user with email/password */
  async registerWithEmail(email: string, password: string, name?: string) {
    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing)
      throw new ConflictException("User with this email already exists");

    const hashed = await bcrypt.hash(password, 10);
    const user = await this.prisma.user.create({
      data: {
        email,
        password: hashed,
        name: name || email,
      },
    });

    return this.serializeUser(user);
  }

  /** Authenticate user by email/password and create a session token */
  async authenticateWithEmail(
    email: string,
    password: string,
    ip?: string,
    userAgent?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user || !user.password) throw new UnauthorizedException();

    const match = await bcrypt.compare(password, user.password);
    if (!match) throw new UnauthorizedException();

    // Create a random token and session
    const token = randomBytes(48).toString("hex");
    await this.createSessionForToken(user.id, token, ip, userAgent);

    return { user: this.serializeUser(user), token };
  }

  /** Change user password after verifying current password and revoke all other sessions */
  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    currentToken?: string,
  ) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.password) throw new UnauthorizedException();

    const match = await bcrypt.compare(currentPassword, user.password);
    if (!match)
      throw new UnauthorizedException("Current password is incorrect");

    const hashed = await bcrypt.hash(newPassword, 10);
    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: { password: hashed },
    });

    const currentTokenHash = currentToken
      ? hashSessionToken(currentToken)
      : null;
    await this.prisma.session.deleteMany({
      where: currentTokenHash
        ? { userId, token: { not: currentTokenHash } }
        : { userId },
    });

    return updatedUser;
  }

  /** Get all active (non-expired) sessions for a user without exposing tokens */
  async getUserSessions(
    userId: string,
    currentToken?: string,
  ): Promise<SanitizedUserSession[]> {
    const currentTokenHash = currentToken
      ? hashSessionToken(currentToken)
      : null;

    const sessions = await this.prisma.session.findMany({
      where: {
        userId,
        expiresAt: {
          gt: new Date(),
        },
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

    return sessions.map((session) => ({
      id: session.id,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
      ip: session.ipAddress ?? null,
      userAgent: session.userAgent ?? null,
      current: currentTokenHash !== null && session.token === currentTokenHash,
    }));
  }

  /** Delete a specific session by id */
  async deleteSessionById(sessionId: string) {
    return this.prisma.session.delete({
      where: { id: sessionId },
    });
  }
}
