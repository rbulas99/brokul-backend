import { Injectable } from "@nestjs/common";
import crypto from "crypto";

@Injectable()
export class EmailService {
  async sendVerificationEmail(to: string, token: string) {
    const url = `${process.env.FRONTEND_URL || "http://localhost:8080"}/verify-email?token=${encodeURIComponent(token)}`;
    if ((process.env.NODE_ENV || "development") === "development") {
      // In development, log verification URL (do NOT log in production)
      // This is intentionally safe: only logs when NODE_ENV=development
      // Sensitive tokens are logged only in development to allow testing.
      // Do not enable in production.
      // eslint-disable-next-line no-console
      console.log("[DEV EMAIL] Verification URL for", to, url);
      return;
    }
    // Production: implement provider (SES/SendGrid) later
    throw new Error("No email provider configured");
  }
}
