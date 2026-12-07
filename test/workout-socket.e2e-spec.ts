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
  const replacementExerciseId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const service = {
    addExerciseBlock: jest.fn(async (_userId, _workoutId, id, setsCount) => {
      workout.blocks.push({
        id: "block-" + (workout.blocks.length + 1),
        position: workout.blocks.length + 1,
        exercises: participants.map((user) => ({
          user,
          exercise: { id },
          sets: Array.from({ length: setsCount }, (_, index) => ({
            id: `${user.id}-set-${index + 1}`,
            position: index + 1,
            reps: null,
            weight: null,
            durationSeconds: null,
          })),
          previousSets: [],
        })),
      });
    }),
    changeOwnBlockExercise: async (userId, _workoutId, blockId, id) => {
      const block = workout.blocks.find((block) => block.id === blockId);
      block.exercises.find((assignment) => assignment.user.id === userId).exercise.id = id;
    },
    updateSet: async (userId, _workoutId, blockId, setId, values) => {
      const block = workout.blocks.find((block) => block.id === blockId);
      const { sets } = block.exercises.find((assignment) => assignment.user.id === userId);
      Object.assign(sets.find((set) => set.id === setId), values);
    },
    removeBlock: async (_userId, _workoutId, blockId) => {
      const index = workout.blocks.findIndex((block) => block.id === blockId);
      workout.blocks.splice(index, 1);
    },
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

  it("sends exercise, block and set changes to participants with or without a workout room subscription", async () => {
    const jwt = new JwtService({
      secret: process.env.JWT_ACCESS_SECRET || "access-secret",
    });
    const tokens = participants.map((user) => jwt.sign({ sub: user.id, type: "access" }));
    for (const token of tokens) {
      const client = io(await app.getUrl(), {
        auth: { token }, autoConnect: false, reconnection: false, transports: ["websocket"],
      });
      clients.push(client);
      const connected = nextEvent(client, "connect");
      client.connect();
      await connected;
    }

    const joined = nextEvent(clients[0], "workout:joined");
    clients[0].emit("workout:join", { workoutId: workout.id });
    await joined;

    const delivered: unknown[][] = clients.map((client) => {
      const events: unknown[] = [];
      client.on("workout:updated", (event) => events.push(event));
      return events;
    });

    async function expectBroadcast(mutation: request.Test) {
      const updates = Promise.all(clients.map((client) => nextEvent(client, "workout:updated")));
      const [response, events] = await Promise.all([mutation, updates]);
      expect(response.body.id).toBe(workout.id);
      for (const event of events) {
        expect(event).toEqual({ workoutId: workout.id, workout: response.body });
      }
      return response.body;
    }

    for (let count = 1; count <= 2; count += 1) {
      const updated = await expectBroadcast(
        request(app.getHttpServer())
          .post(`/workouts/${workout.id}/exercises`)
          .set("Authorization", `Bearer ${tokens[0]}`)
          .send({ exerciseId, setsCount: 3 })
          .expect(201),
      );
      expect(updated.blocks).toHaveLength(count);
      expect(updated.blocks[count - 1].exercises).toHaveLength(2);
      for (const assignment of updated.blocks[count - 1].exercises) {
        expect(assignment.sets).toHaveLength(3);
        expect(assignment.sets[0]).toMatchObject({ reps: null, weight: null, durationSeconds: null });
      }
    }

    const blockPath = `/workouts/${workout.id}/blocks/${workout.blocks[0].id}`;
    const changed = await expectBroadcast(
      request(app.getHttpServer())
        .patch(`${blockPath}/exercise`)
        .set("Authorization", `Bearer ${tokens[1]}`)
        .send({ exerciseId: replacementExerciseId })
        .expect(200),
    );
    expect(changed.blocks[0].exercises[1].exercise.id).toBe(replacementExerciseId);

    const values = { reps: 10, weight: 20 };
    const setId = changed.blocks[0].exercises[1].sets[0].id;
    const withSet = await expectBroadcast(
      request(app.getHttpServer())
        .patch(`${blockPath}/sets/${setId}`)
        .set("Authorization", `Bearer ${tokens[1]}`)
        .send(values)
        .expect(200),
    );
    expect(withSet.blocks[0].exercises[1].sets).toHaveLength(3);
    expect(withSet.blocks[0].exercises[1].sets[0]).toMatchObject({ id: setId, ...values });
    expect(withSet.blocks[0].exercises[0].sets[0]).toMatchObject({ reps: null, weight: null });

    const removed = await expectBroadcast(
      request(app.getHttpServer())
        .delete(blockPath)
        .set("Authorization", `Bearer ${tokens[0]}`)
        .expect(200),
    );
    expect(removed.blocks.map((block) => block.id)).toEqual(["block-2"]);
    expect(delivered.map((events) => events.length)).toEqual([5, 5]);

    expect(service.addExerciseBlock).toHaveBeenLastCalledWith(
      participants[0].id, workout.id, exerciseId, 3,
    );
  });
});
