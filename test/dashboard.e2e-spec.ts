import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import * as request from "supertest";
import { JwtGuard } from "../src/auth/jwt.guard";
import { DashboardController } from "../src/dashboard/dashboard.controller";
import { DashboardService } from "../src/dashboard/dashboard.service";

describe("Dashboard feed", () => {
  let app: INestApplication;
  const preview = jest.fn();
  const list = jest.fn().mockResolvedValue({
    items: [], meta: { page: 1, limit: 20, totalCount: 0, totalPages: 0 },
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [{ provide: DashboardService, useValue: { list, preview } }],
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

  it("uses the signed-in viewer for uncached live previews and rejects malformed ids", async () => {
    const id = "22b3bc6d-0664-4c8f-b7e7-5e2e4a5e3348";
    preview.mockResolvedValueOnce({ id, participants: [] });
    await request(app.getHttpServer()).get(`/dashboard/workouts/${id}/preview`)
      .expect("Cache-Control", "private, no-store").expect(200, { id, participants: [] });
    expect(preview).toHaveBeenCalledWith("viewer", id);
    await request(app.getHttpServer()).get("/dashboard/workouts/invalid/preview").expect(400);
    expect(preview).toHaveBeenCalledTimes(1);
  });

  it.each(["days=7", "option=radar"])("rejects obsolete %s", async query => {
    await request(app.getHttpServer()).get("/dashboard?" + query).expect(400);
  });
});
