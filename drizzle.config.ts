import type { Config } from "drizzle-kit";
import dotenv from "dotenv";
dotenv.config();

const url =
  process.env.DATABASE_URL ||
  "postgresql://postgres:postgres@localhost:5432/training";

export default {
  schema: "./src/database/schema.ts",
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: {
    connectionString: url,
  },
} as Config;
