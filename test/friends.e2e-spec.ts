import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import * as request from "supertest";
import { JwtService } from "@nestjs/jwt";
import { AppModule } from "../src/app.module";
import { DatabaseService } from "../src/database/database.service";
import { FriendsService } from "../src/friends/friends.service";
import { UsersService } from "../src/users/users.service";
import { AppException } from "../src/common/errors/app.exception";
import { ErrorCode } from "../src/common/errors/error-codes";
import {
  FriendSearchStatus,
  FriendshipStatus,
} from "../src/friends/friendship-status";

const userA = {
  id: "11111111-1111-4111-8111-111111111111",
  username: "adam",
  avatarUrl: null,
};
const userB = {
  id: "22222222-2222-4222-8222-222222222222",
  username: "bartek",
  avatarUrl: "/uploads/avatars/bartek.png",
};
const userC = {
  id: "33333333-3333-4333-8333-333333333333",
  username: "celina",
  avatarUrl: null,
};
const userMat = {
  id: "44444444-4444-4444-8444-444444444444",
  username: "Mati",
  avatarUrl: null,
};
const now = new Date("2026-09-02T12:00:00.000Z");

describe("Friends (e2e)", () => {
  let app: INestApplication;
  let tokenA: string;
  let tokenB: string;
  let tokenC: string;
  const service = createFriendsServiceMock();

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = "friends-test-secret";
    const jwt = new JwtService({ secret: "friends-test-secret" });
    tokenA = jwt.sign({ sub: userA.id, type: "access" });
    tokenB = jwt.sign({ sub: userB.id, type: "access" });
    tokenC = jwt.sign({ sub: userC.id, type: "access" });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ pool: { query: async () => ({ rows: [{ ok: 1 }] }) } })
      .overrideProvider(FriendsService)
      .useValue(service)
      .overrideProvider(UsersService)
      .useValue({ findById: async (id: string) => users.find((u) => u.id === id) })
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

  beforeEach(() => service.reset());

  afterAll(async () => {
    await app.close();
  });

  it("A sends request to B as PENDING", async () => {
    const res = await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    expect(res.body.status).toBe(FriendshipStatus.PENDING);
    expect(res.body.user).toEqual(userB);
  });

  it("A cannot send request to A", async () => {
    await asA().post("/friends/requests").send({ userId: userA.id }).expect(400);
  });

  it("A cannot send request to nonexistent user", async () => {
    await asA()
      .post("/friends/requests")
      .send({ userId: "99999999-9999-4999-8999-999999999999" })
      .expect(404);
  });

  it("A cannot send request to B twice", async () => {
    await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asA().post("/friends/requests").send({ userId: userB.id }).expect(400);
  });

  it("crossed request auto-accepts and does not create a second row", async () => {
    await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    const res = await asB().post("/friends/requests").send({ userId: userA.id }).expect(201);
    expect(res.body.status).toBe(FriendshipStatus.ACCEPTED);
    expect(service.friendships()).toHaveLength(1);
  });

  it("GET /friends/outgoing and /friends/incoming split pending requests", async () => {
    await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);

    const a = await asA().get("/friends/outgoing?page=1&limit=20").expect(200);
    expect(a.body[0].user).toEqual(userB);
    expect(a.headers["x-page"]).toBe("1");
    expect(a.headers["x-total-count"]).toBe("1");

    const b = await asB().get("/friends/incoming?page=1&limit=20").expect(200);
    expect(b.body[0].user).toEqual(userA);
    expect(b.headers["x-page"]).toBe("1");
    expect(b.headers["x-total-count"]).toBe("1");
  });

  it("B accepts and friendship is visible symmetrically", async () => {
    const sent = await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asB().post(`/friends/requests/${sent.body.id}/accept`).expect(201);

    const a = await asA().get("/friends").expect(200);
    const b = await asB().get("/friends").expect(200);
    expect(a.body).toEqual([userB]);
    expect(b.body).toEqual([userA]);
    expect(a.headers["x-total-count"]).toBe("1");
  });

  it("GET /friends/:id returns friend profile with weights and recent workouts", async () => {
    const sent = await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asB().post(`/friends/requests/${sent.body.id}/accept`).expect(201);

    const res = await asA().get(`/friends/${userB.id}`).expect(200);

    expect(res.body).toMatchObject({
      id: userB.id,
      username: userB.username,
      bio: "Trening siłowy i bieganie.",
      avatarUrl: "/uploads/avatars/bartek.png",
      heightCm: 181,
      weightHistory: [
        { id: "weight-2", date: "2026-09-02", weight: 81.8 },
        { id: "weight-1", date: "2026-09-01", weight: 82.4 },
      ],
    });
    expect(res.body.recentWorkouts).toHaveLength(5);
    expect(res.body.recentWorkouts[0]).toMatchObject({
      id: "workout-5",
      name: "Pull",
      blocksCount: 4,
    });
  });

  it("GET /friends/:id rejects non-friend profile access", async () => {
    await asA().get(`/friends/${userB.id}`).expect(404);
  });

  it("only receiver can accept pending request", async () => {
    const sent = await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asA().post(`/friends/requests/${sent.body.id}/accept`).expect(403);
    await asC().post(`/friends/requests/${sent.body.id}/accept`).expect(403);
    await asB().post(`/friends/requests/${sent.body.id}/accept`).expect(201);
  });

  it("B can decline and row is deleted", async () => {
    const sent = await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asB().post(`/friends/requests/${sent.body.id}/decline`).expect(204);
    expect(service.friendships()).toHaveLength(0);
  });

  it("A can cancel outgoing request but B cannot", async () => {
    const sent = await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asB().delete(`/friends/requests/${sent.body.id}`).expect(403);
    await asA().delete(`/friends/requests/${sent.body.id}`).expect(204);
    expect(service.friendships()).toHaveLength(0);
  });

  it("A removes B from accepted friends", async () => {
    const sent = await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asB().post(`/friends/requests/${sent.body.id}/accept`).expect(201);
    await asA().delete(`/friends/${userB.id}`).expect(204);

    const a = await asA().get("/friends").expect(200);
    const b = await asB().get("/friends").expect(200);
    expect(a.body).toEqual([]);
    expect(b.body).toEqual([]);
  });

  it("search works case-insensitive and excludes current user", async () => {
    const res = await asA().get("/friends/search?search=MAT&page=1&limit=20").expect(200);
    expect(res.body).toEqual([
      { ...userMat, friendshipStatus: FriendSearchStatus.NONE },
    ]);
  });

  it("search includes FRIEND, REQUEST_SENT, REQUEST_RECEIVED and NONE", async () => {
    await asA().post("/friends/requests").send({ userId: userB.id }).expect(201);
    await asC().post("/friends/requests").send({ userId: userA.id }).expect(201);
    const sent = await asA().post("/friends/requests").send({ userId: userMat.id }).expect(201);
    await request(app.getHttpServer())
      .post(`/friends/requests/${sent.body.id}/accept`)
      .set("Authorization", `Bearer ${new JwtService({ secret: "friends-test-secret" }).sign({ sub: userMat.id, type: "access" })}`)
      .expect(201);

    const res = await asA().get("/friends/search?search=&page=1&limit=20").expect(200);
    expect(statusFor(res.body, userB.id)).toBe(FriendSearchStatus.REQUEST_SENT);
    expect(statusFor(res.body, userC.id)).toBe(FriendSearchStatus.REQUEST_RECEIVED);
    expect(statusFor(res.body, userMat.id)).toBe(FriendSearchStatus.FRIEND);
  });

  it("search returns array and pagination headers", async () => {
    const res = await asA().get("/friends/search?search=a&page=1&limit=2").expect(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.headers["x-page"]).toBe("1");
    expect(res.headers["x-limit"]).toBe("2");
    expect(res.headers["x-total-count"]).toBe("3");
    expect(res.headers["x-total-pages"]).toBe("2");
  });

  function asA() {
    return authed(tokenA);
  }

  function asB() {
    return authed(tokenB);
  }

  function asC() {
    return authed(tokenC);
  }

  function authed(token: string) {
    return {
      get: (url: string) =>
        request(app.getHttpServer()).get(url).set("Authorization", `Bearer ${token}`),
      post: (url: string) =>
        request(app.getHttpServer()).post(url).set("Authorization", `Bearer ${token}`),
      delete: (url: string) =>
        request(app.getHttpServer()).delete(url).set("Authorization", `Bearer ${token}`),
    };
  }
});

const users = [userA, userB, userC, userMat];

function createFriendsServiceMock() {
  let rows: any[] = [];
  let nextId = 1;

  return {
    reset: () => {
      rows = [];
      nextId = 1;
    },
    friendships: () => rows,
    listFriends: async (currentUserId: string, query: any) =>
      paginate(
        rows
          .filter(
            (row) =>
              includesUser(row, currentUserId) &&
              row.status === FriendshipStatus.ACCEPTED,
          )
          .map((row) => preview(otherUserId(row, currentUserId))),
        query,
      ),
    listIncomingRequests: async (currentUserId: string, query: any) =>
      paginate(
        rows
          .filter(
            (row) =>
              row.receiverId === currentUserId &&
              row.status === FriendshipStatus.PENDING,
          )
          .map((row) => pending(row, row.senderId)),
        query,
      ),
    listOutgoingRequests: async (currentUserId: string, query: any) =>
      paginate(
        rows
          .filter(
            (row) =>
              row.senderId === currentUserId &&
              row.status === FriendshipStatus.PENDING,
          )
          .map((row) => pending(row, row.receiverId)),
        query,
      ),
    search: async (currentUserId: string, query: any) => {
      const page = query.page ?? 1;
      const limit = query.limit ?? 20;
      const search = String(query.search ?? "").toLowerCase();
      const matches = users.filter(
        (user) =>
          user.id !== currentUserId &&
          user.username.toLowerCase().includes(search),
      );
      const items = matches.slice((page - 1) * limit, page * limit).map((user) => ({
        ...user,
        friendshipStatus: relationshipStatus(rows, currentUserId, user.id),
      }));
      return {
        items,
        meta: {
          page,
          limit,
          totalCount: matches.length,
          totalPages: Math.ceil(matches.length / limit),
        },
      };
    },
    getFriendProfile: async (currentUserId: string, friendUserId: string) => {
      const row = rows.find(
        (item) =>
          item.status === FriendshipStatus.ACCEPTED &&
          pairMatches(item, currentUserId, friendUserId),
      );
      if (!row) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);
      return {
        ...friendProfile(friendUserId),
        weightHistory: friendWeightHistory(friendUserId),
        recentWorkouts: friendRecentWorkouts(friendUserId),
      };
    },
    sendRequest: async (currentUserId: string, targetUserId: string) => {
      if (currentUserId === targetUserId) {
        throw new AppException(ErrorCode.FRIEND_REQUEST_SELF, 400);
      }
      const target = users.find((user) => user.id === targetUserId);
      if (!target) throw new AppException(ErrorCode.USER_NOT_FOUND, 404);
      const existing = rows.find((row) => pairMatches(row, currentUserId, targetUserId));
      if (existing?.status === FriendshipStatus.ACCEPTED) {
        throw new AppException(ErrorCode.FRIEND_ALREADY_EXISTS, 400);
      }
      if (existing?.status === FriendshipStatus.PENDING) {
        if (existing.senderId === currentUserId) {
          throw new AppException(ErrorCode.FRIEND_REQUEST_ALREADY_SENT, 400);
        }
        existing.status = FriendshipStatus.ACCEPTED;
        existing.updatedAt = now;
        return requestResponse(existing, target);
      }
      const created = {
        id: `aaaaaaaa-aaaa-4aaa-8aaa-${String(nextId++).padStart(12, "0")}`,
        senderId: currentUserId,
        receiverId: targetUserId,
        status: FriendshipStatus.PENDING,
        createdAt: now,
        updatedAt: now,
      };
      rows.push(created);
      return requestResponse(created, target);
    },
    acceptRequest: async (currentUserId: string, requestId: string) => {
      const row = rows.find((item) => item.id === requestId);
      if (!row) throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
      if (row.receiverId !== currentUserId) {
        throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_RECEIVER, 403);
      }
      row.status = FriendshipStatus.ACCEPTED;
      return row;
    },
    declineRequest: async (currentUserId: string, requestId: string) => {
      const row = rows.find((item) => item.id === requestId);
      if (!row) throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
      if (row.receiverId !== currentUserId) {
        throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_RECEIVER, 403);
      }
      rows = rows.filter((item) => item.id !== requestId);
    },
    cancelRequest: async (currentUserId: string, requestId: string) => {
      const row = rows.find((item) => item.id === requestId);
      if (!row) throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_FOUND, 404);
      if (row.senderId !== currentUserId) {
        throw new AppException(ErrorCode.FRIEND_REQUEST_NOT_SENDER, 403);
      }
      rows = rows.filter((item) => item.id !== requestId);
    },
    removeFriend: async (currentUserId: string, friendUserId: string) => {
      const row = rows.find(
        (item) =>
          item.status === FriendshipStatus.ACCEPTED &&
          pairMatches(item, currentUserId, friendUserId),
      );
      if (!row) throw new AppException(ErrorCode.FRIEND_NOT_FOUND, 404);
      rows = rows.filter((item) => item.id !== row.id);
    },
  };
}

function pending(row: any, userId: string) {
  return {
    requestId: row.id,
    user: preview(userId),
    createdAt: row.createdAt,
  };
}

function requestResponse(row: any, user: any) {
  return {
    id: row.id,
    status: row.status,
    user,
    createdAt: row.createdAt,
  };
}

function preview(userId: string) {
  return users.find((user) => user.id === userId);
}

function friendProfile(userId: string) {
  const user = preview(userId);
  if (!user) throw new AppException(ErrorCode.USER_NOT_FOUND, 404);
  if (userId === userB.id) {
    return {
      ...user,
      bio: "Trening siłowy i bieganie.",
      heightCm: 181,
    };
  }
  return {
    ...user,
    bio: null,
    avatarUrl: null,
    heightCm: null,
  };
}

function friendWeightHistory(userId: string) {
  if (userId !== userB.id) return [];
  return [
    { id: "weight-2", date: "2026-09-02", weight: 81.8 },
    { id: "weight-1", date: "2026-09-01", weight: 82.4 },
  ];
}

function friendRecentWorkouts(userId: string) {
  if (userId !== userB.id) return [];
  return [
    recentWorkout("workout-5", "Pull", 4),
    recentWorkout("workout-4", "Upper", 4),
    recentWorkout("workout-3", "Lower", 5),
    recentWorkout("workout-2", "Push", 5),
    recentWorkout("workout-1", "Legs", 3),
  ];
}

function recentWorkout(id: string, name: string, blocksCount: number) {
  return {
    id,
    name,
    status: "COMPLETED",
    startedAt: now,
    completedAt: now,
    blocksCount,
  };
}

function includesUser(row: any, userId: string) {
  return row.senderId === userId || row.receiverId === userId;
}

function otherUserId(row: any, userId: string) {
  return row.senderId === userId ? row.receiverId : row.senderId;
}

function pairMatches(row: any, firstUserId: string, secondUserId: string) {
  return (
    (row.senderId === firstUserId && row.receiverId === secondUserId) ||
    (row.senderId === secondUserId && row.receiverId === firstUserId)
  );
}

function relationshipStatus(rows: any[], currentUserId: string, targetUserId: string) {
  const row = rows.find((item) => pairMatches(item, currentUserId, targetUserId));
  if (!row) return FriendSearchStatus.NONE;
  if (row.status === FriendshipStatus.ACCEPTED) return FriendSearchStatus.FRIEND;
  return row.senderId === currentUserId
    ? FriendSearchStatus.REQUEST_SENT
    : FriendSearchStatus.REQUEST_RECEIVED;
}

function statusFor(items: any[], userId: string) {
  return items.find((item) => item.id === userId)?.friendshipStatus;
}

function paginate(items: any[], query: any) {
  const page = query.page ?? 1;
  const limit = query.limit ?? 20;
  return {
    items: items.slice((page - 1) * limit, page * limit),
    meta: {
      page,
      limit,
      totalCount: items.length,
      totalPages: Math.ceil(items.length / limit),
    },
  };
}
