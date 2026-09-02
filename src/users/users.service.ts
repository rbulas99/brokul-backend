import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../database/database.service";
import { users } from "../database/schema";
import { eq } from "drizzle-orm";

export type UserRecord = {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  emailVerified: boolean;
  isAdmin: boolean;
  bio: string | null;
  avatarUrl: string | null;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class UsersService {
  constructor(private db: DatabaseService) {}

  async createUser({
    username,
    email,
    passwordHash,
  }: {
    username: string;
    email: string;
    passwordHash: string;
  }) {
    const username_ci = username.trim().toLowerCase();
    const email_ci = email.trim().toLowerCase();
    const insert = await this.db.db
      .insert(users)
      .values({
        username,
        username_ci,
        email,
        email_ci,
        passwordHash,
        emailVerified: false,
      })
      .returning();
    return insert[0] as UserRecord;
  }

  async findByUsernameCI(username: string) {
    const username_ci = username.trim().toLowerCase();
    const res = await this.db.db
      .select()
      .from(users)
      .where(eq(users.username_ci, username_ci))
      .limit(1);
    return res[0] as UserRecord | undefined;
  }

  async findByEmailCI(email: string) {
    const email_ci = email.trim().toLowerCase();
    const res = await this.db.db
      .select()
      .from(users)
      .where(eq(users.email_ci, email_ci))
      .limit(1);
    return res[0] as UserRecord | undefined;
  }

  async findById(id: string) {
    const res = await this.db.db
      .select()
      .from(users)
      .where(eq(users.id, id))
      .limit(1);
    return res[0] as UserRecord | undefined;
  }
}
