import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import * as request from "supertest";
import { JwtService } from "@nestjs/jwt";
import { AppModule } from "../src/app.module";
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
    });
  });

  it("PATCH /profile updates bio", async () => {
    const res = await authed()
      .patch("/profile")
      .send({ bio: "Trenuję 4 razy w tygodniu." })
      .expect(200);
    expect(res.body.bio).toBe("Trenuję 4 razy w tygodniu.");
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

  return {
    reset: () => {
      current = baseProfile();
    },
    getProfile: async () => current,
    updateProfile: async (_userId: string, dto: any) => {
      current = { ...current, bio: dto.bio ?? null, updatedAt: now };
      return current;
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
    createdAt: now,
    updatedAt: now,
  };
}
