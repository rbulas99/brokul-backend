import {
  Controller,
  Post,
  Body,
  UseGuards,
  Req,
  Get,
} from "@nestjs/common";
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { AuthService } from "./auth.service";
import { RegisterDto } from "./dto/register.dto";
import { LoginDto } from "./dto/login.dto";
import { VerifyEmailDto } from "./dto/verify-email.dto";
import { ResendVerificationDto } from "./dto/resend-verification.dto";
import { RefreshDto } from "./dto/refresh.dto";
import { JwtGuard } from "./jwt.guard";
import { RateLimiterMemory } from "rate-limiter-flexible";
import { AppException } from "../common/errors/app.exception";
import { ErrorCode } from "../common/errors/error-codes";

const limiter = new RateLimiterMemory({ points: 5, duration: 60 });

@ApiTags("Auth")
@Controller("auth")
export class AuthController {
  constructor(private auth: AuthService) {}

  private async consumeKey(key: string) {
    try {
      await limiter.consume(key);
    } catch {
      throw new AppException(ErrorCode.RATE_LIMIT_EXCEEDED, 429);
    }
  }

  @ApiOperation({ summary: "Register a new user" })
  @ApiResponse({ status: 201, description: "User registered" })
  @Post("register")
  async register(@Body() dto: RegisterDto, @Req() req: any) {
    await this.consumeKey(req.ip || "global");
    const res = await this.auth.register(dto.username, dto.email, dto.password);
    return res;
  }

  @ApiOperation({ summary: "Verify email address" })
  @ApiResponse({ status: 201, description: "Email verified" })
  @Post("verify-email")
  async verify(@Body() dto: VerifyEmailDto, @Req() req: any) {
    await this.consumeKey(req.ip || "global");
    return this.auth.verifyEmail(dto.token);
  }

  @ApiOperation({ summary: "Resend verification email" })
  @ApiResponse({ status: 201, description: "Verification email resent" })
  @Post("resend-verification")
  async resend(@Body() dto: ResendVerificationDto, @Req() req: any) {
    await this.consumeKey(req.ip || "global");
    return this.auth.resendVerification(dto.email);
  }

  @ApiOperation({ summary: "Log in with username and password" })
  @ApiResponse({ status: 201, description: "Access and refresh tokens issued" })
  @Post("login")
  async login(@Body() dto: LoginDto, @Req() req: any) {
    await this.consumeKey(req.ip || "global");
    return this.auth.login(dto.username, dto.password);
  }

  @ApiOperation({ summary: "Refresh access token" })
  @ApiResponse({ status: 201, description: "New token pair issued" })
  @Post("refresh")
  async refresh(@Body() dto: RefreshDto, @Req() req: any) {
    await this.consumeKey(req.ip || "global");
    return this.auth.refresh(dto.refreshToken);
  }

  @ApiOperation({ summary: "Log out using refresh token" })
  @ApiResponse({ status: 201, description: "Refresh token revoked" })
  @Post("logout")
  async logout(@Body() dto: RefreshDto) {
    return this.auth.logout(dto.refreshToken);
  }

  @ApiBearerAuth()
  @ApiOperation({ summary: "Get current user" })
  @ApiResponse({ status: 200, description: "Current user returned" })
  @UseGuards(JwtGuard)
  @Get("me")
  async me(@Req() req: any) {
    const userId = req.user?.id;
    return this.auth.me(userId);
  }
}
