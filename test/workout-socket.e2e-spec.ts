import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { io, Socket } from "socket.io-client";
import * as request from "supertest";
import { WorkoutsController } from "../src/workouts/workouts.controller";
import { WorkoutsService } from "../src/workouts/workouts.service";
import { WebsocketGateway } from "../src/websocket/websocket.gateway";
import { DatabaseService } from "../src/database/database.service";

function nextEvent(socket: Socket, event: string): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error("Missing socket event: " + event));
    }, 3000);
    const listener = (payload: any) => {
      clearTimeout(timer);
      resolve(payload);
    };
    socket.once(event, listener);
  });
}

describe("Workout HTTP to Socket.IO", () => {
  let app: INestApplication;
  const clients: Socket[] = [];
  const participants = [
    { id: "11111111-1111-4111-8111-111111111111", username: "mati" },
    { id: "22222222-2222-4222-8222-222222222222", username: "kuba" },
  ];
  const workout = {
    id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    name: "Push day",
    status: "active",
    participants,
    blocks: [] as any[],
  };
  const exerciseId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const service = {
    addExerciseBlock: jest.fn(async (_userId, _workoutId, id) => {
      workout.blocks.push({
        id: "block-" + (workout.blocks.length + 1),
        position: workout.blocks.length + 1,
        exercises: participants.map((user) => ({
          user, exercise: { id }, sets: [], previousSets: [],
        })),
      });
    }),
    getSnapshot: async () => workout,
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [WorkoutsController],
      providers: [
        WebsocketGateway,
        { provide: WorkoutsService, useValue: service },
        {
          provide: DatabaseService,
          useValue: {
            db: {
              select: () => ({
                from: () => ({
                  where: () => ({ limit: async () => [participants[0]] }),
                }),
              }),
            },
          },
        },
      ],
    }).compile();
    app = module.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, "127.0.0.1");
  });

  afterAll(async () => {
    clients.forEach((client) => client.disconnect());
    await app?.close();
  });

  it("delivers the complete updated workout to both participants after each POST", async () => {
    const jwt = new JwtService({
      secret: process.env.JWT_ACCESS_SECRET || "access-secret",
    });
    const tokens = participants.map((user) => jwt.sign({ sub: user.id, type: "access" }));
    for (const token of tokens) {
      const client = io(await app.getUrl(), {
        auth: { token }, autoConnect: false, reconnection: false,
      });
      clients.push(client);
      const connected = nextEvent(client, "connect");
      client.connect();
      await connected;
      const joined = nextEvent(client, "workout:joined");
      client.emit("workout:join", { workoutId: workout.id });
      await joined;
    }

    for (let count = 1; count <= 2; count += 1) {
      const received = Promise.all(clients.map((client) => nextEvent(client, "workout:updated")));
      const response = await request(app.getHttpServer())
        .post("/workouts/" + workout.id + "/exercises")
        .set("Authorization", "Bearer " + tokens[0])
        .send({ exerciseId })
        .expect(201);
      const events = await received;
      expect(response.body.id).toBe(workout.id);
      expect(response.body.blocks).toHaveLength(count);
      expect(response.body.blocks[count - 1].exercises).toHaveLength(2);
      for (const event of events) {
        expect(event).toEqual({ workoutId: workout.id, workout: response.body });
      }
    }
    expect(service.addExerciseBlock).toHaveBeenLastCalledWith(
      participants[0].id, workout.id, exerciseId,
    );
  });
});
