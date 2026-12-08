import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Req,
  Body,
  Param,
  HttpCode,
  HttpStatus,
  UseGuards,
  UnauthorizedException,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { AuthService } from "./auth.service";
import { GetUser } from "./core/get-user.decorator";
import { JwtAuthGuard } from "./guards/jwt-auth.guard";
import { Public } from "./core/public.decorator";
import { SignUpDto } from "./dto/sign-up.dto";
import { SignInDto } from "./dto/sign-in.dto";
import { ChangePasswordDto } from "./dto/change-password.dto";

@Controller("auth")
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  private serializeUser(user: any) {
    if (!user) return null;
    const { password, image, ...rest } = user;
    return {
      ...rest,
      avatarUrl: image ?? null,
    };
  }

  private extractToken(req?: any): string | undefined {
    if (!req) return undefined;

    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      const token = authHeader.slice(7).trim();
      if (token) return token;
    }

    if (req.cookies) {
      return req.cookies["auth_token"] || req.cookies["token"] || undefined;
    }

    return undefined;
  }

  // Sign up with email/password
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("/signup")
  @HttpCode(HttpStatus.CREATED)
  async signUp(@Body() body: SignUpDto) {
    const user = await this.authService.registerWithEmail(
      body.email,
      body.password,
      body.name,
    );
    return { user: this.serializeUser(user) };
  }

  // Sign in with email/password -> returns a session token
  @Public()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post("/signin")
  @HttpCode(HttpStatus.OK)
  async signIn(@Req() req: any, @Body() body: SignInDto) {
    const ip = req.ip;
    const userAgent = req.headers["user-agent"] as string | undefined;
    const { user, token } = await this.authService.authenticateWithEmail(
      body.email,
      body.password,
      ip,
      userAgent,
    );
    return { user: this.serializeUser(user), token };
  }

  // Verify a bearer token and create a session
  @Public()
  @Throttle({ default: { limit: 15, ttl: 60_000 } })
  @Post("/verify")
  @HttpCode(HttpStatus.OK)
  async verify(@Req() req: any) {
    const authHeader = req.headers?.authorization || req.headers?.Authorization;
    let token: string | undefined;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
      token = authHeader.slice(7).trim();
    }

    const user = await this.authService.validateTokenAndGetUser(token);
    if (!user) throw new UnauthorizedException();

    await this.authService.createSessionForToken(
      user.id,
      token ?? "",
      req.ip,
      req.headers["user-agent"] as string,
    );

    return { user: this.serializeUser(user) };
  }

  // Get current authenticated user
  @Get("/me")
  @UseGuards(JwtAuthGuard)
  me(@GetUser() user: any) {
    return { user: this.serializeUser(user) };
  }

  // Logout: revoke session for current token
  @Post("/logout")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(@Req() req: any) {
    const token = this.extractToken(req);
    if (token) await this.authService.revokeSession(token);
  }

  // Change password with verification of current password
  @Put("/change-password")
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @GetUser() user: any,
    @Body() body: ChangePasswordDto,
    @Req() req?: any,
  ) {
    const currentToken = this.extractToken(req);
    await this.authService.changePassword(
      user.id,
      body.currentPassword,
      body.newPassword,
      currentToken,
    );
    return { message: "Password changed successfully" };
  }

  // Get all active sessions for current user
  @Get("/sessions")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async getSessions(@GetUser() user: any, @Req() req?: any) {
    const currentToken = this.extractToken(req);
    const sessions = await this.authService.getUserSessions(
      user.id,
      currentToken,
    );
    return { sessions };
  }

  // Delete a specific session
  @Delete("/sessions/:id")
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  async deleteSession(@Param("id") sessionId: string, @GetUser() user: any) {
    // Verify that the session belongs to the current user
    const session = await this.authService.getUserSessions(user.id);
    if (!session.find((s) => s.id === sessionId)) {
      throw new UnauthorizedException(
        "Session not found or does not belong to this user",
      );
    }
    await this.authService.deleteSessionById(sessionId);
    return { message: "Session terminated successfully" };
  }
}
