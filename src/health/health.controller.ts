import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { DatabaseService } from "../database/database.service";

@ApiTags("Health")
@Controller()
export class HealthController {
  constructor(private db: DatabaseService) {}

  @ApiOperation({ summary: "Check API and database health" })
  @ApiResponse({ status: 200, description: "Health status returned" })
  @Get("health")
  async health() {
    // quick db check
    try {
      await this.db.pool.query("SELECT 1");
      return { status: "ok" };
    } catch (err) {
      return { status: "error" };
    }
  }
}
