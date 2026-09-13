import { Injectable } from "@nestjs/common";
import { UsersService } from "../users/users.service";
import { EmailService } from "../email/email.service";
import * as crypto from "crypto";
import * as argon2 from "argon2";
import { DatabaseService } from "../database/database.service";
import {
  emailVerificationTokens,
  authSessions,
  users,
} from "../database/schema";
import { ErrorCode } from "../common/errors/error-codes";
import { AppException } from "../common/errors/app.exception";
import { JwtService } from "@nestjs/jwt";
import { eq, sql } from "drizzle-orm";
import { Pool } from "pg";

@Injectable()
export class AuthService {
  private jwtService: JwtService;
  constructor(
    private users: UsersService,
    private emailService: EmailService,
    private db: DatabaseService,
  ) {
    this.jwtService = new JwtService({
      secret: process.env.JWT_ACCESS_SECRET || "access-secret",
      signOptions: { expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || "15m" },
    });
  }

  async register(username: string, email: string, password: string) {
    const normalizedEmail = email.trim().toLowerCase();
    const normalizedUsername = username.trim();

    // Check collisions first
    const existingUserByUsername =
      await this.users.findByUsernameCI(normalizedUsername);
    if (existingUserByUsername)
      throw new AppException(ErrorCode.AUTH_USERNAME_TAKEN);
    const existingUserByEmail = await this.users.findByEmailCI(normalizedEmail);
    if (existingUserByEmail) throw new AppException(ErrorCode.AUTH_EMAIL_TAKEN);

    const passwordHash = await argon2.hash(password, { type: argon2.argon2id });

    try {
      const created = await this.users.createUser({
        username: normalizedUsername,
        email: normalizedEmail,
        passwordHash,
      });
      await this.createAndSendVerification(created.id, normalizedEmail);
      return { id: created.id };
    } catch (err: any) {
      // map unique violation from db
      if (err?.code === "23505") {
        throw new AppException(ErrorCode.AUTH_USERNAME_TAKEN);
      }
      throw err;
    }
  }

  private async createAndSendVerification(userId: string, email: string) {
    const token = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const expiresIn = process.env.EMAIL_VERIFICATION_EXPIRES_IN || "24h";
    const expiresAt = new Date(Date.now() + parseDuration(expiresIn));

    await this.db.db
      .insert(emailVerificationTokens)
      .values({ userId, tokenHash, expiresAt })
      .execute();
    await this.emailService.sendVerificationEmail(email, token);
  }

  async verifyEmail(token: string) {
    const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
    const row = await this.db.db
      .select()
      .from(emailVerificationTokens)
      .where(eq(emailVerificationTokens.tokenHash, tokenHash))
      .limit(1);
    const rec = row[0];
    if (!rec) throw new AppException(ErrorCode.AUTH_VERIFICATION_TOKEN_INVALID);
    if (new Date(rec.expiresAt) < new Date()) {
      throw new AppException(ErrorCode.AUTH_VERIFICATION_TOKEN_EXPIRED);
    }
    await this.db.db
      .update(users)
      .set({ emailVerified: true })
      .where(eq(users.id, rec.userId))
      .execute();
    await this.db.db
      .delete(emailVerificationTokens)
      .where(eq(emailVerificationTokens.id, rec.id))
      .execute();
    return { ok: true };
  }

  async resendVerification(email: string) {
    const user = await this.users.findByEmailCI(email);
    // respond success without revealing existence
    if (!user) return { ok: true };
    if (user.emailVerified)
      throw new AppException(ErrorCode.AUTH_EMAIL_ALREADY_VERIFIED);
    await this.createAndSendVerification(user.id, user.email);
    return { ok: true };
  }

  async login(username: string, password: string) {
    const user = await this.users.findByUsernameCI(username);
    if (!user) throw new AppException(ErrorCode.AUTH_INVALID_CREDENTIALS);
    const passOk = await argon2.verify(user.passwordHash, password);
    if (!passOk) throw new AppException(ErrorCode.AUTH_INVALID_CREDENTIALS);
    if (!user.emailVerified)
      throw new AppException(ErrorCode.AUTH_EMAIL_NOT_VERIFIED);

    const accessToken = this.jwtService.sign({ sub: user.id, type: "access" });
    const refreshToken = crypto.randomBytes(64).toString("hex");
    const refreshHash = crypto
      .createHash("sha256")
      .update(refreshToken)
      .digest("hex");
    const expiresInMs = parseDuration(
      process.env.JWT_REFRESH_EXPIRES_IN || "30d",
    );
    const expiresAt = new Date(Date.now() + expiresInMs);
    await this.db.db
      .insert(authSessions)
      .values({ userId: user.id, refreshTokenHash: refreshHash, expiresAt })
      .execute();
    return { accessToken, refreshToken, user: this.toSessionUser(user) };
  }

  async refresh(oldRefreshToken: string) {
    const refreshHash = crypto
      .createHash("sha256")
      .update(oldRefreshToken)
      .digest("hex");
    const row = await this.db.db
      .select()
      .from(authSessions)
      .where(eq(authSessions.refreshTokenHash, refreshHash))
      .limit(1);
    const rec = row[0];
    if (!rec) throw new AppException(ErrorCode.AUTH_REFRESH_TOKEN_INVALID);
    if (rec.revokedAt)
      throw new AppException(ErrorCode.AUTH_REFRESH_TOKEN_REVOKED);
    if (new Date(rec.expiresAt) < new Date())
      throw new AppException(ErrorCode.AUTH_REFRESH_TOKEN_EXPIRED);

    // rotate: revoke old and create new
    await this.db.db.execute(
      sql`UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE id = ${rec.id}`,
    );

    const refreshToken = crypto.randomBytes(64).toString("hex");
    const refreshTokenHash = crypto
      .createHash("sha256")
      .update(refreshToken)
      .digest("hex");
    const expiresAt = new Date(
      Date.now() + parseDuration(process.env.JWT_REFRESH_EXPIRES_IN || "30d"),
    );
    await this.db.db
      .insert(authSessions)
      .values({ userId: rec.userId, refreshTokenHash, expiresAt })
      .execute();

    const accessToken = this.jwtService.sign({
      sub: rec.userId,
      type: "access",
    });
    return { accessToken, refreshToken };
  }

  async logout(refreshToken: string) {
    const refreshHash = crypto
      .createHash("sha256")
      .update(refreshToken)
      .digest("hex");
    await this.db.db.execute(
      sql`UPDATE auth_sessions SET revoked_at = CURRENT_TIMESTAMP WHERE refresh_token_hash = ${refreshHash}`,
    );
    return { ok: true };
  }

  async me(userId: string) {
    const user = await this.users.findById(userId);
    if (!user) throw new AppException(ErrorCode.NOT_FOUND, 404);
    return this.toSessionUser(user);
  }

  private toSessionUser(user: {
    id: string;
    username: string;
    email: string;
    emailVerified: boolean;
    isAdmin: boolean;
    bio: string | null;
    avatarUrl: string | null;
    createdAt: Date;
  }) {
    return {
      id: user.id,
      username: user.username,
      email: user.email,
      emailVerified: user.emailVerified,
      isAdmin: user.isAdmin,
      bio: user.bio,
      avatarUrl: user.avatarUrl,
      createdAt: user.createdAt,
    };
  }
}

function parseDuration(spec: string) {
  // supports numbers in ms or simple multipliers like 15m, 30d, 24h
  const n = Number(spec);
  if (!isNaN(n)) return n;
  const m = spec.match(/^(\d+)(ms|s|m|h|d)$/);
  if (!m) return 0;
  const val = Number(m[1]);
  switch (m[2]) {
    case "ms":
      return val;
    case "s":
      return val * 1000;
    case "m":
      return val * 60 * 1000;
    case "h":
      return val * 60 * 60 * 1000;
    case "d":
      return val * 24 * 60 * 60 * 1000;
    default:
      return 0;
  }
}
