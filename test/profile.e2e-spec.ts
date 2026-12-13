import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import * as request from "supertest";
import { JwtService } from "@nestjs/jwt";
import { AppModule } from "../src/app.module";
import { AppException } from "../src/common/errors/app.exception";
import { ErrorCode } from "../src/common/errors/error-codes";
import { DatabaseService } from "../src/database/database.service";
import { ProfileService } from "../src/profile/profile.service";

const userId = "11111111-1111-4111-8111-111111111111";
const now = new Date("2026-09-02T12:00:00.000Z");

describe("Profile (e2e)", () => {
  let app: INestApplication;
  let token: string;
  const profile = createProfileServiceMock();

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = "profile-test-secret";
    token = new JwtService({ secret: "profile-test-secret" }).sign({
      sub: userId,
      type: "access",
    });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ pool: { query: async () => ({ rows: [{ ok: 1 }] }) } })
      .overrideProvider(ProfileService)
      .useValue(profile)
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

  beforeEach(() => profile.reset());

  afterAll(async () => {
    await app.close();
  });

  it("GET /profile returns current profile", async () => {
    const res = await authed().get("/profile").expect(200);
    expect(res.body).toMatchObject({
      id: userId,
      username: "adam",
      email: "adam@example.com",
      bio: null,
      avatarUrl: null,
      heightCm: null,
    });
  });

  it("PATCH /profile updates username, bio and height", async () => {
    const res = await authed()
      .patch("/profile")
      .send({
        username: "adam-updated",
        bio: "Trenuję 4 razy w tygodniu.",
        heightCm: 182,
      })
      .expect(200);
    expect(res.body.username).toBe("adam-updated");
    expect(res.body.bio).toBe("Trenuję 4 razy w tygodniu.");
    expect(res.body.heightCm).toBe(182);
  });

  it("rejects unsupported or null privacy settings", async () => {
    await authed().patch("/profile").send({ isPublicProfile: true }).expect(400);
    await authed().patch("/profile").send({ showWorkoutNamesToFriends: null }).expect(400);
  });

  it("manages profile weight history", async () => {
    const first = await authed()
      .post("/profile/weights")
      .send({ date: "2026-09-01", weight: 82.5 })
      .expect(201);
    expect(first.body).toMatchObject({
      date: "2026-09-01",
      weight: 82.5,
    });

    await authed()
      .post("/profile/weights")
      .send({ date: "2026-09-01", weight: 83 })
      .expect(409);

    const updated = await authed()
      .patch(`/profile/weights/${first.body.id}`)
      .send({ date: "2026-09-02", weight: 82 })
      .expect(200);
    expect(updated.body).toMatchObject({
      date: "2026-09-02",
      weight: 82,
    });

    const list = await authed().get("/profile/weights?page=1&limit=20").expect(200);
    expect(list.body).toHaveLength(1);
    expect(list.headers["x-total-count"]).toBe("1");

    await authed().delete(`/profile/weights/${first.body.id}`).expect(204);
    const empty = await authed().get("/profile/weights").expect(200);
    expect(empty.body).toHaveLength(0);
  });

  it("POST /profile/avatar uploads avatar", async () => {
    const res = await authed()
      .post("/profile/avatar")
      .attach("avatar", Buffer.from("fake-image"), {
        filename: "avatar.png",
        contentType: "image/png",
      })
      .expect(201);
    expect(res.body.avatarUrl).toMatch(/^\/uploads\/avatars\//);
  });

  it("DELETE /profile/avatar removes avatar", async () => {
    await profile.setAvatar(userId, "/uploads/avatars/avatar.png");
    const res = await authed().delete("/profile/avatar").expect(200);
    expect(res.body.avatarUrl).toBeNull();
  });

  function authed() {
    return {
      get: (url: string) =>
        request(app.getHttpServer()).get(url).set("Authorization", `Bearer ${token}`),
      patch: (url: string) =>
        request(app.getHttpServer()).patch(url).set("Authorization", `Bearer ${token}`),
      post: (url: string) =>
        request(app.getHttpServer()).post(url).set("Authorization", `Bearer ${token}`),
      delete: (url: string) =>
        request(app.getHttpServer()).delete(url).set("Authorization", `Bearer ${token}`),
    };
  }
});

function createProfileServiceMock() {
  let current = baseProfile();
  let weights: any[] = [];
  let nextWeight = 1;

  return {
    reset: () => {
      current = baseProfile();
      weights = [];
      nextWeight = 1;
    },
    getProfile: async () => current,
    updateProfile: async (_userId: string, dto: any) => {
      current = {
        ...current,
        username: dto.username === undefined ? current.username : dto.username.trim(),
        bio: dto.bio === undefined ? current.bio : dto.bio ?? null,
        heightCm: dto.heightCm === undefined ? current.heightCm : dto.heightCm ?? null,
        updatedAt: now,
      };
      return current;
    },
    listWeights: async (_userId: string, query: any) => {
      const page = query.page ?? 1;
      const limit = query.limit ?? 20;
      return {
        items: weights.slice((page - 1) * limit, page * limit),
        meta: {
          page,
          limit,
          totalCount: weights.length,
          totalPages: Math.ceil(weights.length / limit),
        },
      };
    },
    addWeight: async (_userId: string, dto: any) => {
      if (weights.some((weight) => weight.date === dto.date)) {
        throw new AppException(ErrorCode.USER_WEIGHT_DATE_ALREADY_EXISTS, 409);
      }
      const weight = {
        id: `99999999-9999-4999-8999-${String(nextWeight++).padStart(12, "0")}`,
        date: dto.date,
        weight: dto.weight,
        createdAt: now,
        updatedAt: now,
      };
      weights.push(weight);
      return weight;
    },
    updateWeight: async (_userId: string, weightId: string, dto: any) => {
      const weight = weights.find((item) => item.id === weightId);
      if (!weight) throw new AppException(ErrorCode.USER_WEIGHT_NOT_FOUND, 404);
      if (weights.some((item) => item.id !== weightId && item.date === dto.date)) {
        throw new AppException(ErrorCode.USER_WEIGHT_DATE_ALREADY_EXISTS, 409);
      }
      weight.date = dto.date;
      weight.weight = dto.weight;
      weight.updatedAt = now;
      return weight;
    },
    removeWeight: async (_userId: string, weightId: string) => {
      const weight = weights.find((item) => item.id === weightId);
      if (!weight) throw new AppException(ErrorCode.USER_WEIGHT_NOT_FOUND, 404);
      weights = weights.filter((item) => item.id !== weightId);
    },
    setAvatar: async (_userId: string, avatarUrl: string) => {
      current = { ...current, avatarUrl, updatedAt: now };
      return current;
    },
    removeAvatar: async () => {
      current = { ...current, avatarUrl: null, updatedAt: now };
      return current;
    },
  };
}

function baseProfile() {
  return {
    id: userId,
    username: "adam",
    email: "adam@example.com",
    emailVerified: true,
    isAdmin: false,
    bio: null,
    avatarUrl: null,
    heightCm: null,
    createdAt: now,
    updatedAt: now,
  };
}
