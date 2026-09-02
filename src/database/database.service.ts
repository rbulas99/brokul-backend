import { Injectable, OnModuleDestroy } from "@nestjs/common";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import * as schema from "./schema";

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  public pool: Pool;
  public db: ReturnType<typeof drizzle>;

  constructor() {
    const url =
      process.env.DATABASE_URL ||
      "postgresql://postgres:postgres@localhost:5432/training";
    this.pool = new Pool({ connectionString: url });
    this.db = drizzle(this.pool, { schema });
  }

  async onModuleDestroy() {
    await this.pool.end();
  }
}
