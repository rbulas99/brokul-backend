import {
  pgTable,
  text,
  uuid,
  timestamp,
  boolean as booleanCol,
  varchar,
  index,
} from "drizzle-orm/pg-core";

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  username: varchar("username", { length: 50 }).notNull(),
  username_ci: text("username_ci").notNull(),
  email: varchar("email", { length: 320 }).notNull(),
  email_ci: text("email_ci").notNull(),
  passwordHash: text("password_hash").notNull(),
  emailVerified: booleanCol("email_verified").notNull(),
  isAdmin: booleanCol("is_admin").default(false).notNull(),
  bio: text("bio"),
  avatarUrl: text("avatar_url"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const emailVerificationTokens = pgTable("email_verification_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  tokenHash: text("token_hash").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const authSessions = pgTable("auth_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  userId: uuid("user_id").notNull(),
  refreshTokenHash: text("refresh_token_hash").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  revokedAt: timestamp("revoked_at"),
});

export const exercises = pgTable(
  "exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    namePl: varchar("name_pl", { length: 255 }).notNull(),
    nameEn: varchar("name_en", { length: 255 }).notNull(),
    descriptionPl: text("description_pl"),
    descriptionEn: text("description_en"),
    bodyPart: varchar("body_part", { length: 32 }).notNull(),
    isBodyweight: booleanCol("is_bodyweight").default(false).notNull(),
    isCardio: booleanCol("is_cardio").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
    isRemoved: booleanCol("is_removed").default(false).notNull(),
    removedAt: timestamp("removed_at"),
  },
  (table) => ({
    bodyPartIdx: index("exercises_body_part_idx").on(table.bodyPart),
    isBodyweightIdx: index("exercises_is_bodyweight_idx").on(
      table.isBodyweight,
    ),
    isCardioIdx: index("exercises_is_cardio_idx").on(table.isCardio),
    isRemovedIdx: index("exercises_is_removed_idx").on(table.isRemoved),
    namePlIdx: index("exercises_name_pl_idx").on(table.namePl),
    nameEnIdx: index("exercises_name_en_idx").on(table.nameEn),
  }),
);

export const friendships = pgTable(
  "friendships",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    senderId: uuid("sender_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    receiverId: uuid("receiver_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    status: varchar("status", { length: 16 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    senderIdIdx: index("friendships_sender_id_idx").on(table.senderId),
    receiverIdIdx: index("friendships_receiver_id_idx").on(table.receiverId),
    statusIdx: index("friendships_status_idx").on(table.status),
  }),
);
