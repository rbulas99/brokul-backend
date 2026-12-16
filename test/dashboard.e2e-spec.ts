import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { JwtGuard } from "../src/auth/jwt.guard";
import { DashboardController } from "../src/dashboard/dashboard.controller";
import { DashboardService } from "../src/dashboard/dashboard.service";

describe("Dashboard feed", () => {
  let app: INestApplication;
  const list = jest.fn().mockResolvedValue({
    items: [], meta: { page: 1, limit: 20, totalCount: 0, totalPages: 0 },
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [{ provide: DashboardService, useValue: { list } }],
    }).overrideGuard(JwtGuard).useValue({
      canActivate(context: any) {
        context.switchToHttp().getRequest().user = { id: "viewer" };
        return true;
      },
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterAll(() => app.close());

  it("serves the chart in the paginated feed without any parameters", async () => {
    const items = [{ type: "weeklySummary" }, { type: "friendWorkoutCompleted" }, { type: "radar" }];
    list.mockResolvedValueOnce({ items, meta: { page: 1, limit: 20, totalCount: 3, totalPages: 1 } });
    await request(app.getHttpServer()).get("/dashboard").expect("X-Page", "1").expect(200, items);
    expect(list).toHaveBeenCalledWith("viewer", {});
  });

  it.each(["days=7", "option=radar"])("rejects obsolete %s", async query => {
    await request(app.getHttpServer()).get("/dashboard?" + query).expect(400);
  });
});
