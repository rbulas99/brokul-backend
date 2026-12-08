import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import * as request from "supertest";
import { JwtService } from "@nestjs/jwt";
import { AppModule } from "../src/app.module";
import { DatabaseService } from "../src/database/database.service";
import { ExercisesService } from "../src/exercises/exercises.service";
import { RankingMetric } from "../src/exercises/ranking-metric";
import { UsersService } from "../src/users/users.service";

const now = new Date("2026-09-02T12:00:00.000Z");
const sampleExercises = [
  exercise("1", "Wyciskanie sztangi", "Barbell Bench Press", "CHEST", false, false),
  exercise("2", "Uginanie ramion", "Barbell Curl", "BICEPS", false, false),
  exercise("3", "Podciąganie", "Pull Up", "BACK", true, false),
  exercise("4", "Wyciskanie nad głowę", "Overhead Press", "SHOULDERS", false, false),
  exercise("5", "Bieganie", "Running", "FULL_BODY", true, true),
  exercise("6", "Rower", "Cycling", "FULL_BODY", false, true),
  { ...exercise("7", "Usunięte", "Removed Bench Press", "CHEST", false, false), isRemoved: true, removedAt: now },
];

describe("Exercises (e2e)", () => {
  let app: INestApplication;
  let token: string;
  let adminToken: string;
  const service = createExerciseServiceMock();

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = "test-secret";
    const jwt = new JwtService({ secret: "test-secret" });
    token = jwt.sign({ sub: "user-id", type: "access" });
    adminToken = jwt.sign({ sub: "admin-id", type: "access" });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ pool: { query: async () => ({ rows: [{ ok: 1 }] }) } })
      .overrideProvider(ExercisesService)
      .useValue(service)
      .overrideProvider(UsersService)
      .useValue({
        findById: async (id: string) => ({ id, isAdmin: id === "admin-id" }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it("GET /exercises returns an array with pagination headers", async () => {
    const res = await authGet("/exercises").expect(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.headers["x-page"]).toBe("1");
    expect(res.headers["x-limit"]).toBe("20");
    expect(res.headers["x-total-count"]).toBe("6");
    expect(res.headers["x-total-pages"]).toBe("1");
  });

  it("search=bench matches nameEn", async () => {
    const res = await authGet("/exercises?search=bench").expect(200);
    expect(res.body.map((item: any) => item.nameEn)).toEqual([
      "Barbell Bench Press",
    ]);
  });

  it("search=wyciskanie matches namePl", async () => {
    const res = await authGet("/exercises?search=wyciskanie").expect(200);
    expect(res.body.map((item: any) => item.namePl)).toEqual([
      "Wyciskanie sztangi",
      "Wyciskanie nad głowę",
    ]);
  });

  it("bodyParts=CHEST returns only CHEST", async () => {
    const res = await authGet("/exercises?bodyParts=CHEST").expect(200);
    expect(res.body.every((item: any) => item.bodyPart === "CHEST")).toBe(true);
  });

  it("bodyParts=CHEST,BICEPS returns CHEST or BICEPS", async () => {
    const res = await authGet("/exercises?bodyParts=CHEST,BICEPS").expect(200);
    expect(res.body.map((item: any) => item.bodyPart).sort()).toEqual([
      "BICEPS",
      "CHEST",
    ]);
  });

  it("bodyParts=CHEST,BACK,SHOULDERS supports multiselect", async () => {
    const res = await authGet(
      "/exercises?bodyParts=CHEST,BACK,SHOULDERS",
    ).expect(200);
    expect(res.body.map((item: any) => item.bodyPart).sort()).toEqual([
      "BACK",
      "CHEST",
      "SHOULDERS",
    ]);
  });

  it("isBodyweight=true returns only bodyweight exercises", async () => {
    const res = await authGet("/exercises?isBodyweight=true").expect(200);
    expect(res.body.every((item: any) => item.isBodyweight)).toBe(true);
  });

  it("isBodyweight=false returns only non-bodyweight exercises", async () => {
    const res = await authGet("/exercises?isBodyweight=false").expect(200);
    expect(res.body.every((item: any) => !item.isBodyweight)).toBe(true);
  });

  it("isCardio=true returns only cardio exercises", async () => {
    const res = await authGet("/exercises?isCardio=true").expect(200);
    expect(res.body.every((item: any) => item.isCardio)).toBe(true);
  });

  it("isCardio=false returns only non-cardio exercises", async () => {
    const res = await authGet("/exercises?isCardio=false").expect(200);
    expect(res.body.every((item: any) => !item.isCardio)).toBe(true);
  });

  it("combines search and bodyParts", async () => {
    const res = await authGet(
      "/exercises?search=press&bodyParts=CHEST,SHOULDERS",
    ).expect(200);
    expect(res.body.map((item: any) => item.nameEn).sort()).toEqual([
      "Barbell Bench Press",
      "Overhead Press",
    ]);
  });

  it("combines bodyParts and isBodyweight", async () => {
    const res = await authGet(
      "/exercises?bodyParts=BACK,CHEST&isBodyweight=true",
    ).expect(200);
    expect(res.body.map((item: any) => item.nameEn)).toEqual(["Pull Up"]);
  });

  it("combines search, bodyParts, isBodyweight and isCardio", async () => {
    const res = await authGet(
      "/exercises?search=running&bodyParts=FULL_BODY&isBodyweight=true&isCardio=true",
    ).expect(200);
    expect(res.body.map((item: any) => item.nameEn)).toEqual(["Running"]);
  });

  it("hides removed exercises from user list", async () => {
    const res = await authGet("/exercises?search=removed").expect(200);
    expect(res.body).toEqual([]);
  });

  it("GET /exercises/:id/history returns paginated exercise history", async () => {
    const res = await authGet("/exercises/1/history?page=1&limit=20").expect(200);
    expect(res.headers["x-total-count"]).toBe("1");
    expect(res.body[0]).toMatchObject({
      workoutId: "workout-id",
      workoutName: "Push day",
      sets: [
        {
          position: 1,
          reps: 5,
          weight: 100,
          durationSeconds: null,
          isWarming: false,
        },
      ],
    });
  });

  it("GET /exercises/:id/ranking returns top friends by estimated 1RM", async () => {
    const res = await authGet("/exercises/1/ranking").expect(200);
    expect(res.body).toEqual([
      {
        userId: "friend-id",
        username: "kuba",
        oneRepMax: 116.67,
        points: 116.67,
        weight: 100,
        reps: 5,
        workoutId: "friend-workout-id",
        workoutName: "Push day",
        completedAt: now.toISOString(),
      },
    ]);
  });

  it("GET /exercises/:id/ranking accepts the Wilks metric", async () => {
    const res = await authGet("/exercises/1/ranking?metric=wilks").expect(200);
    expect(res.body[0]).toMatchObject({ oneRepMax: 116.67, points: 79.72 });
  });

  it("GET /exercises/:id/ranking rejects an unknown metric", async () => {
    await authGet("/exercises/1/ranking?metric=unknown").expect(400);
  });

  it("USER gets 403 on admin endpoint", async () => {
    await request(app.getHttpServer())
      .get("/admin/exercises")
      .set("Authorization", `Bearer ${token}`)
      .expect(403);
  });

  it("ADMIN create returns 201", async () => {
    await adminPost("/admin/exercises")
      .send({
        namePl: "Nowe",
        nameEn: "New",
        bodyPart: "OTHER",
        isBodyweight: false,
        isCardio: false,
      })
      .expect(201);
  });

  it("ADMIN update returns 200", async () => {
    await request(app.getHttpServer())
      .patch("/admin/exercises/1")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ nameEn: "Updated Bench Press" })
      .expect(200);
  });

  it("ADMIN soft delete returns 204", async () => {
    await request(app.getHttpServer())
      .delete("/admin/exercises/1")
      .set("Authorization", `Bearer ${adminToken}`)
      .expect(204);
  });

  it("ADMIN restore returns success", async () => {
    await adminPost("/admin/exercises/7/restore").expect(201);
  });

  it("admin includeRemoved=false excludes removed", async () => {
    const res = await adminGet("/admin/exercises").expect(200);
    expect(res.body.some((item: any) => item.isRemoved)).toBe(false);
  });

  it("admin includeRemoved=true includes removed", async () => {
    const res = await adminGet("/admin/exercises?includeRemoved=true").expect(200);
    expect(res.body.some((item: any) => item.isRemoved)).toBe(true);
  });

  function authGet(url: string) {
    return request(app.getHttpServer())
      .get(url)
      .set("Authorization", `Bearer ${token}`);
  }

  function adminGet(url: string) {
    return request(app.getHttpServer())
      .get(url)
      .set("Authorization", `Bearer ${adminToken}`);
  }

  function adminPost(url: string) {
    return request(app.getHttpServer())
      .post(url)
      .set("Authorization", `Bearer ${adminToken}`);
  }
});

function createExerciseServiceMock() {
  return {
    listForUser: async (query: any) => list(query, false),
    listForAdmin: async (query: any) => list(query, Boolean(query.includeRemoved)),
    findForUser: async (id: string) =>
      sampleExercises.find((item) => item.id === id && !item.isRemoved),
    findForAdmin: async (id: string) => sampleExercises.find((item) => item.id === id),
    create: async (dto: any) => ({ ...exercise("8", dto.namePl, dto.nameEn, dto.bodyPart, false, false), ...dto }),
    update: async (id: string, dto: any) => ({ ...sampleExercises[0], id, ...dto }),
    remove: async () => undefined,
    restore: async (id: string) => ({ ...sampleExercises[6], id, isRemoved: false, removedAt: null }),
    history: async (_currentUserId: string, _exerciseId: string, query: any) => ({
      items: [
        {
          workoutId: "workout-id",
          workoutName: "Push day",
          completedAt: now,
          sets: [
            {
              id: "set-id",
              position: 1,
              reps: 5,
              weight: 100,
              durationSeconds: null,
              isWarming: false,
            },
          ],
        },
      ],
      meta: {
        page: query.page ?? 1,
        limit: query.limit ?? 20,
        totalCount: 1,
        totalPages: 1,
      },
    }),
    ranking: async (_currentUserId: string, _exerciseId: string, metric: RankingMetric) => [
      {
        userId: "friend-id",
        username: "kuba",
        oneRepMax: 116.67,
        points: metric === RankingMetric.WILKS ? 79.72 : 116.67,
        weight: 100,
        reps: 5,
        workoutId: "friend-workout-id",
        workoutName: "Push day",
        completedAt: now,
      },
    ],
  };
}

function list(query: any, includeRemoved: boolean) {
  let rows = sampleExercises.slice();
  if (!includeRemoved) rows = rows.filter((item) => !item.isRemoved);
  if (query.search) {
    const search = String(query.search).toLowerCase();
    rows = rows.filter(
      (item) =>
        item.namePl.toLowerCase().includes(search) ||
        item.nameEn.toLowerCase().includes(search),
    );
  }
  if (query.bodyParts) {
    const parts = String(query.bodyParts).split(",");
    rows = rows.filter((item) => parts.includes(item.bodyPart));
  }
  if (query.isBodyweight !== undefined) {
    rows = rows.filter((item) => item.isBodyweight === query.isBodyweight);
  }
  if (query.isCardio !== undefined) {
    rows = rows.filter((item) => item.isCardio === query.isCardio);
  }

  return {
    items: rows,
    meta: {
      page: query.page ?? 1,
      limit: query.limit ?? 20,
      totalCount: rows.length,
      totalPages: Math.ceil(rows.length / (query.limit ?? 20)),
    },
  };
}

function exercise(
  id: string,
  namePl: string,
  nameEn: string,
  bodyPart: string,
  isBodyweight: boolean,
  isCardio: boolean,
) {
  return {
    id,
    namePl,
    nameEn,
    descriptionPl: `${namePl} opis`,
    descriptionEn: `${nameEn} description`,
    bodyPart,
    isBodyweight,
    isCardio,
    createdAt: now,
    updatedAt: now,
    isRemoved: false,
    removedAt: null,
  };
}
