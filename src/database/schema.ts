import { sql } from "drizzle-orm";
import {
  pgTable,
  primaryKey,
  text,
  uuid,
  timestamp,
  boolean as booleanCol,
  varchar,
  index,
  integer,
  uniqueIndex,
  numeric,
  date,
} from "drizzle-orm/pg-core";
import { WilksCategory } from "../common/scoring/wilks";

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
  avatarUpdatedAt: timestamp("avatar_updated_at"),
  showWorkoutNamesToFriends: booleanCol("show_workout_names_to_friends")
    .default(true)
    .notNull(),
  heightCm: integer("height_cm"),
  wilksCategory: varchar("wilks_category", {
    length: 6,
  }).$type<WilksCategory>(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const userWeights = pgTable(
  "user_weights",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    date: date("date").notNull(),
    weight: numeric("weight", { precision: 5, scale: 2 }).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    userDateUniqueIdx: uniqueIndex("user_weights_user_date_idx").on(
      table.userId,
      table.date,
    ),
    userDateIdx: index("user_weights_user_date_order_idx").on(
      table.userId,
      table.date,
    ),
  }),
);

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
    allowWeightIncrement: booleanCol("allow_weight_increment")
      .default(false)
      .notNull(),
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

export const workouts = pgTable(
  "workouts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: varchar("name", { length: 120 }).notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    isRepeat: booleanCol("is_repeat").default(false).notNull(),
    status: varchar("status", { length: 16 }).notNull(),
    startedAt: timestamp("started_at"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    createdByIdx: index("workouts_created_by_idx").on(table.createdBy),
    statusIdx: index("workouts_status_idx").on(table.status),
    startedAtIdx: index("workouts_started_at_idx").on(table.startedAt),
  }),
);

export const workoutParticipants = pgTable(
  "workout_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workoutId: uuid("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at").defaultNow().notNull(),
  },
  (table) => ({
    workoutUserUniqueIdx: uniqueIndex(
      "workout_participants_workout_user_idx",
    ).on(table.workoutId, table.userId),
    workoutIdIdx: index("workout_participants_workout_id_idx").on(
      table.workoutId,
    ),
    userIdIdx: index("workout_participants_user_id_idx").on(table.userId),
  }),
);

export const workoutBlocks = pgTable(
  "workout_blocks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workoutId: uuid("workout_id")
      .notNull()
      .references(() => workouts.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    workoutPositionUniqueIdx: uniqueIndex(
      "workout_blocks_workout_position_idx",
    ).on(table.workoutId, table.position),
    workoutIdIdx: index("workout_blocks_workout_id_idx").on(table.workoutId),
  }),
);

export const workoutBlockExercises = pgTable(
  "workout_block_exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    blockId: uuid("block_id")
      .notNull()
      .references(() => workoutBlocks.id, { onDelete: "cascade" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    nextNote: varchar("next_note", { length: 500 }),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    pendingNotesIdx: index("workout_pending_notes_idx")
      .on(table.userId, table.exerciseId)
      .where(sql`${table.nextNote} IS NOT NULL`),
    blockUserUniqueIdx: uniqueIndex(
      "workout_block_exercises_block_user_idx",
    ).on(table.blockId, table.userId),
    blockIdIdx: index("workout_block_exercises_block_id_idx").on(table.blockId),
    userIdIdx: index("workout_block_exercises_user_id_idx").on(table.userId),
    exerciseIdIdx: index("workout_block_exercises_exercise_id_idx").on(
      table.exerciseId,
    ),
  }),
);

export const workoutExerciseSets = pgTable(
  "workout_exercise_sets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    workoutBlockExerciseId: uuid("workout_block_exercise_id")
      .notNull()
      .references(() => workoutBlockExercises.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    reps: integer("reps"),
    weight: numeric("weight", { precision: 7, scale: 2 }),
    durationSeconds: integer("duration_seconds"),
    isPrefilled: booleanCol("is_prefilled").default(false).notNull(),
    isWarming: booleanCol("is_warming").default(false).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    assignmentPositionUniqueIdx: uniqueIndex(
      "workout_exercise_sets_assignment_position_idx",
    ).on(table.workoutBlockExerciseId, table.position),
    assignmentIdIdx: index("workout_exercise_sets_assignment_id_idx").on(
      table.workoutBlockExerciseId,
    ),
  }),
);

export const workoutTemplates = pgTable(
  "workout_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: varchar("name", { length: 120 }).notNull(),
    description: text("description"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    userIdIdx: index("workout_templates_user_id_idx").on(table.userId),
    userNameIdx: index("workout_templates_user_name_idx").on(
      table.userId,
      table.name,
    ),
  }),
);

export const workoutTemplateExercises = pgTable(
  "workout_template_exercises",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    templateId: uuid("template_id")
      .notNull()
      .references(() => workoutTemplates.id, { onDelete: "cascade" }),
    exerciseId: uuid("exercise_id")
      .notNull()
      .references(() => exercises.id, { onDelete: "restrict" }),
    setsCount: integer("sets_count").default(3).notNull(),
    position: integer("position").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => ({
    templatePositionUniqueIdx: uniqueIndex(
      "workout_template_exercises_template_position_idx",
    ).on(table.templateId, table.position),
    templateIdIdx: index("workout_template_exercises_template_id_idx").on(
      table.templateId,
    ),
    exerciseIdIdx: index("workout_template_exercises_exercise_id_idx").on(
      table.exerciseId,
    ),
  }),
);

export const workoutTemplateShares = pgTable(
  "workout_template_shares",
  {
    templateId: uuid("template_id").notNull()
      .references(() => workoutTemplates.id, { onDelete: "cascade" }),
    friendshipId: uuid("friendship_id").notNull()
      .references(() => friendships.id, { onDelete: "cascade" }),
  },
  (table) => ({
    pk: primaryKey({ columns: [table.templateId, table.friendshipId] }),
    friendshipIdx: index("workout_template_shares_friendship_idx").on(table.friendshipId),
  }),
);

export const plannedWorkouts = pgTable("planned_workouts", {
  id: uuid("id").defaultRandom().primaryKey(),
  creatorId: uuid("creator_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  name: varchar("name", { length: 120 }).notNull(),
  description: text("description"),
  repeatWorkoutId: uuid("repeat_workout_id").references(() => workouts.id, { onDelete: "set null" }),
  templateId: uuid("template_id").references(() => workoutTemplates.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
}, table => ({ expiry: index("planned_workouts_expiry").on(table.endsAt) }));

export const plannedWorkoutMembers = pgTable("planned_workout_members", {
  planId: uuid("plan_id").notNull().references(() => plannedWorkouts.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
}, table => ({
  pk: primaryKey({ columns: [table.planId, table.userId] }),
  member: index("planned_member_idx").on(table.userId),
}));

export const plannedWorkoutExercises = pgTable("planned_workout_exercises", {
  id: uuid("id").defaultRandom().primaryKey(),
  planId: uuid("plan_id").notNull().references(() => plannedWorkouts.id, { onDelete: "cascade" }),
  exerciseId: uuid("exercise_id").notNull().references(() => exercises.id, { onDelete: "restrict" }),
  position: integer("position").notNull(),
  setsCount: integer("sets_count").default(3).notNull(),
}, table => ({
  position: uniqueIndex("planned_workout_exercises_plan_id_position_key").on(table.planId, table.position),
}));

export const notifications = pgTable("notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  recipientId: uuid("recipient_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  actorId: uuid("actor_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  planName: text("plan_name"),
  planId: uuid("plan_id").references(() => plannedWorkouts.id, { onDelete: "set null" }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  readAt: timestamp("read_at", { withTimezone: true }),
}, table => ({
  inbox: index("notifications_inbox").on(table.recipientId, table.createdAt.desc(), table.id.desc()),
  plan: index("notifications_plan").on(table.planId),
}));
