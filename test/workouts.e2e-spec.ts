import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import * as request from "supertest";
import { JwtService } from "@nestjs/jwt";
import { AppModule } from "../src/app.module";
import { DatabaseService } from "../src/database/database.service";
import { WorkoutsService } from "../src/workouts/workouts.service";
import { WorkoutStatus } from "../src/workouts/workout-status";
import { AppException } from "../src/common/errors/app.exception";
import { ErrorCode } from "../src/common/errors/error-codes";
import { WebsocketGateway } from "../src/websocket/websocket.gateway";

const mati = { id: "11111111-1111-4111-8111-111111111111", username: "mati" };
const kuba = { id: "22222222-2222-4222-8222-222222222222", username: "kuba" };
const adam = { id: "33333333-3333-4333-8333-333333333333", username: "adam" };
const piotr = { id: "44444444-4444-4444-8444-444444444444", username: "piotr" };
const bench = exercise("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Bench Press", false);
const squat = exercise("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Squat", false);
const dumbbell = exercise("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "Dumbbell Bench Press", false);
const pullup = exercise("99999999-9999-4999-8999-999999999991", "Pull-up", false, true);
const run = exercise("99999999-9999-4999-8999-999999999992", "Run", false, false, true);
const removedExercise = exercise("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Removed", true);
const templateId = "12345678-1234-4234-8234-123456789012";
const now = new Date("2026-09-02T12:00:00.000Z");

describe("Workouts (e2e)", () => {
  let app: INestApplication;
  let tokenMati: string;
  let tokenKuba: string;
  let tokenPiotr: string;
  const service = createWorkoutsServiceMock();
  const websocket = {
    emitWorkoutUpdated: jest.fn(),
  };

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = "workouts-test-secret";
    const jwt = new JwtService({ secret: "workouts-test-secret" });
    tokenMati = jwt.sign({ sub: mati.id, type: "access" });
    tokenKuba = jwt.sign({ sub: kuba.id, type: "access" });
    tokenPiotr = jwt.sign({ sub: piotr.id, type: "access" });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ pool: { query: async () => ({ rows: [{ ok: 1 }] }) } })
      .overrideProvider(WorkoutsService)
      .useValue(service)
      .overrideProvider(WebsocketGateway)
      .useValue(websocket)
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

  beforeEach(() => {
    service.reset();
    jest.clearAllMocks();
  });

  afterAll(async () => {
    await app.close();
  });

  it("creates workout without friends and auto-adds creator", async () => {
    const res = await asMati().post("/workouts").send(createPayload()).expect(201);
    expect(res.body.name).toBe("Push day");
    expect(res.body.status).toBe(WorkoutStatus.ACTIVE);
    expect(res.body.participants).toEqual([mati]);
  });

  it("allows a repeat source instead of a name and validates the identifiers", async () => {
    await asMati().post("/workouts").send({}).expect(400);
    await asMati().post("/workouts").send({ repeatWorkoutId: "invalid" }).expect(400);
    await asMati().post("/workouts").send({ repeatWorkoutId: bench.id, repeatParticipantId: "invalid" }).expect(400);
    await asMati().post("/workouts").send({ repeatWorkoutId: bench.id }).expect(201);
  });

  it("creates workout when optional template is null", async () => {
    const res = await asMati()
      .post("/workouts")
      .send({ ...createPayload(), templateId: null })
      .expect(201);

    expect(res.body.blocks).toEqual([]);
  });

  it("creates workout with friends and returns three participants", async () => {
    const res = await asMati()
      .post("/workouts")
      .send(createPayload([kuba.id, adam.id]))
      .expect(201);
    expect(res.body.participants).toEqual([mati, kuba, adam]);
    expect(websocket.emitWorkoutUpdated).toHaveBeenCalledWith(
      res.body.id,
      expect.objectContaining({
        id: res.body.id,
        participants: [mati, kuba, adam],
      }),
      [mati.id, kuba.id, adam.id],
    );
  });

  it("rejects duplicate, creator, non-friend, pending friend and nonexistent participants", async () => {
    await asMati().post("/workouts").send(createPayload([kuba.id, kuba.id])).expect(400);
    await asMati().post("/workouts").send(createPayload([mati.id])).expect(400);
    await asMati().post("/workouts").send(createPayload([piotr.id])).expect(400);
    service.markPending(adam.id);
    await asMati().post("/workouts").send(createPayload([adam.id])).expect(400);
    await asMati()
      .post("/workouts")
      .send(createPayload(["99999999-9999-4999-8999-999999999999"]))
      .expect(404);
  });

  it("rejects creating second active workout for any participant", async () => {
    await asMati().post("/workouts").send(createPayload([kuba.id])).expect(201);
    await asMati().post("/workouts").send(createPayload()).expect(400);
    await asKuba().post("/workouts").send(createPayload()).expect(400);
  });

  it("GET /workouts/active returns current active workout", async () => {
    await asMati().post("/workouts").send(createPayload([kuba.id])).expect(201);
    const res = await asMati().get("/workouts/active").expect(200);
    expect(res.body.name).toBe("Push day");
    expect(res.body.status).toBe(WorkoutStatus.ACTIVE);
  });

  it("GET /workouts/active returns 404 when there is no active workout", async () => {
    await asMati().get("/workouts/active").expect(404);
  });

  it("creates workout from template with blocks and empty sets", async () => {
    service.addTemplate(templateId, mati.id, [bench.id, squat.id]);

    const res = await asMati()
      .post("/workouts")
      .send(createPayload([kuba.id], templateId))
      .expect(201);

    expect(res.body.blocks).toHaveLength(2);
    expect(res.body.blocks.map((block: any) => block.position)).toEqual([1, 2]);
    expect(res.body.blocks[0].exercises.map((item: any) => item.exercise.id)).toEqual([
      bench.id,
      bench.id,
    ]);
    expect(res.body.blocks[1].exercises.map((item: any) => item.exercise.id)).toEqual([
      squat.id,
      squat.id,
    ]);
    expect(res.body.blocks[0].exercises[0].sets).toHaveLength(3);
  });

  it("rejects starting workout from someone else's template", async () => {
    service.addTemplate(templateId, kuba.id, [bench.id]);

    await asMati()
      .post("/workouts")
      .send(createPayload([], templateId))
      .expect(404);
  });

  it("requires a valid number of initial sets", async () => {
    const workout = await createMatiKubaAdam();
    for (const body of [
      { exerciseId: bench.id },
      { exerciseId: bench.id, setsCount: 0 },
      { exerciseId: bench.id, setsCount: 1.5 },
      { exerciseId: bench.id, setsCount: 51 },
    ]) {
      await asMati().post(`/workouts/${workout.id}/exercises`).send(body).expect(400);
    }

    await asMati().get(`/workouts/${workout.id}`).expect(200).expect((response) => {
      expect(response.body.blocks).toEqual([]);
    });
  });

  it("adds blocks with assignments for all participants and increasing positions", async () => {
    const workout = await createMatiKubaAdam();
    const first = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    expect(first.body.blocks[0].position).toBe(1);
    expect(first.body.blocks[0].exercises.map((item: any) => item.exercise.id)).toEqual([
      bench.id,
      bench.id,
      bench.id,
    ]);
    const sets = first.body.blocks[0].exercises.flatMap((assignment: any) => {
      expect(assignment.sets.map((set: any) => set.position)).toEqual([1, 2, 3]);
      return assignment.sets;
    });
    expect(new Set(sets.map((set: any) => set.id)).size).toBe(9);
    for (const set of sets) {
      expect(set).toMatchObject({ reps: null, weight: null, durationSeconds: null });
    }

    const second = await asKuba()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: squat.id, setsCount: 2 })
      .expect(201);
    expect(second.body.blocks[1].position).toBe(2);
    expect(second.body.blocks[1].exercises.every((item: any) => item.sets.length === 2)).toBe(true);
    expect(second.body.id).toBe(workout.id);
    expect(second.body.blocks).toHaveLength(2);
    expect(second.body.blocks[0]).toEqual(first.body.blocks[0]);
    expect(second.body.participants).toEqual([mati, kuba, adam]);
    expect(websocket.emitWorkoutUpdated).toHaveBeenLastCalledWith(
      workout.id,
      expect.objectContaining({ id: workout.id }),
      [mati.id, kuba.id, adam.id],
    );
    const snapshot = websocket.emitWorkoutUpdated.mock.lastCall[1];
    expect(JSON.parse(JSON.stringify(snapshot.blocks))).toEqual(second.body.blocks);
  });

  it("changes only current participant assignment inside a block", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);

    const changed = await asKuba()
      .patch(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/exercise`)
      .send({ exerciseId: dumbbell.id })
      .expect(200);

    expect(changed.body.id).toBe(workout.id);
    expect(changed.body.blocks[0].exercises).toHaveLength(3);
    expect(
      changed.body.blocks[0].exercises.find((item: any) => item.user.id === kuba.id).exercise.id,
    ).toBe(dumbbell.id);
    expect(
      changed.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).exercise.id,
    ).toBe(bench.id);

    const full = await asMati().get(`/workouts/${workout.id}`).expect(200);
    const assignments = full.body.blocks[0].exercises;
    expect(assignments.find((item: any) => item.user.id === kuba.id).exercise.id).toBe(
      dumbbell.id,
    );
    expect(assignments.find((item: any) => item.user.id === mati.id).exercise.id).toBe(
      bench.id,
    );
  });

  it("adds strength sets and includes them in block and workout details", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);

    const set = await asMati()
      .post(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets`)
      .send({ reps: 8, weight: 82.5 })
      .expect(201);
    expect(set.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).sets.at(-1)).toMatchObject({
      position: 4,
      reps: 8,
      weight: 82.5,
      durationSeconds: null,
      isWarming: false,
    });

    const singleBlock = await asMati()
      .get(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}`)
      .expect(200);
    expect(
      singleBlock.body.exercises.find((item: any) => item.user.id === mati.id).sets,
    ).toHaveLength(4);

    const full = await asKuba().get(`/workouts/${workout.id}`).expect(200);
    expect(
      full.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).sets.at(-1)
        .reps,
    ).toBe(8);
  });

  it("returns previous sets for the same exercise from previous completed workout", async () => {
    const previousWorkout = await asMati().post("/workouts").send(createPayload()).expect(201);
    const previousBlock = await asMati()
      .post(`/workouts/${previousWorkout.body.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    await asMati()
      .post(`/workouts/${previousWorkout.body.id}/blocks/${previousBlock.body.blocks[0].id}/sets`)
      .send({ reps: 8, weight: 82.5, isWarming: true })
      .expect(201);
    await asMati().post(`/workouts/${previousWorkout.body.id}/complete`).expect(201);

    const currentWorkout = await asMati().post("/workouts").send(createPayload()).expect(201);
    const currentBlock = await asMati()
      .post(`/workouts/${currentWorkout.body.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);

    const assignment = currentBlock.body.blocks[0].exercises.find(
      (item: any) => item.user.id === mati.id,
    );
    expect(assignment.sets).toHaveLength(3);
    expect(assignment.previousSets).toHaveLength(1);
    expect(assignment.previousSets[0]).toMatchObject({
      reps: 8,
      weight: 82.5,
      isWarming: true,
    });
  });

  it("does not use a newer workout as previous sets source", async () => {
    const currentWorkout = await asMati().post("/workouts").send(createPayload()).expect(201);
    const currentBlock = await asMati()
      .post(`/workouts/${currentWorkout.body.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);

    const assignment = currentBlock.body.blocks[0].exercises.find(
      (item: any) => item.user.id === mati.id,
    );
    expect(assignment.previousSets).toEqual([]);
  });

  it("validates bodyweight and cardio set payloads", async () => {
    const workout = await createMatiKubaAdam();
    const bodyweightBlock = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: pullup.id, setsCount: 3 })
      .expect(201);
    await asMati()
      .post(`/workouts/${workout.id}/blocks/${bodyweightBlock.body.blocks[0].id}/sets`)
      .send({ reps: 10 })
      .expect(201);
    await asMati()
      .post(`/workouts/${workout.id}/blocks/${bodyweightBlock.body.blocks[0].id}/sets`)
      .send({ reps: 10, weight: 5 })
      .expect(400);

    const cardioBlock = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: run.id, setsCount: 3 })
      .expect(201);
    await asMati()
      .post(`/workouts/${workout.id}/blocks/${cardioBlock.body.blocks[1].id}/sets`)
      .send({ durationSeconds: 120 })
      .expect(201);
    await asMati()
      .post(`/workouts/${workout.id}/blocks/${cardioBlock.body.blocks[1].id}/sets`)
      .send({ reps: 12 })
      .expect(400);
  });

  it("updates and deletes own sets while keeping positions compact", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);

    const first = await asMati()
      .post(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets`)
      .send({ reps: 8, weight: 80, isWarming: true })
      .expect(201);
    expect(first.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).sets.at(-1).isWarming).toBe(true);
    await asMati()
      .post(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets`)
      .send({ reps: 7, weight: 82.5 })
      .expect(201);
    const third = await asMati()
      .post(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets`)
      .send({ reps: 6, weight: 85 })
      .expect(201);

    const updated = await asMati()
      .patch(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets/${third.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).sets.at(-1).id}`)
      .send({ reps: 5, isWarming: true })
      .expect(200);
    expect(updated.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).sets.at(-1)).toMatchObject({
      position: 6,
      reps: 5,
      weight: 85,
      isWarming: true,
    });

    await asMati()
      .delete(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets/${first.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).sets.at(-1).id}`)
      .expect(200);
    const singleBlock = await asMati()
      .get(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}`)
      .expect(200);
    expect(
      singleBlock.body.exercises
        .find((item: any) => item.user.id === mati.id)
        .sets.map((set: any) => set.position),
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it("prevents editing another participant set", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    const assignment = block.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id);
    const setPath = `/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets/${assignment.sets[0].id}`;

    await asKuba().patch(setPath).send({ reps: 9 }).expect(403);
    const updated = await asMati().patch(setPath).send({ reps: 8, weight: 80 }).expect(200);
    const sets = updated.body.blocks[0].exercises.find((item: any) => item.user.id === mati.id).sets;
    expect(sets).toHaveLength(3);
    expect(sets[0]).toMatchObject({ id: assignment.sets[0].id, reps: 8, weight: 80 });
    expect(sets[1]).toMatchObject({ reps: null, weight: null });
  });

  it("blocks changing exercise after current participant recorded sets", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);

    await asMati()
      .patch(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/exercise`)
      .send({ exerciseId: dumbbell.id })
      .expect(200);
    await asMati()
      .post(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets`)
      .send({ reps: 8, weight: 80 })
      .expect(201);
    await asMati()
      .patch(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/exercise`)
      .send({ exerciseId: squat.id })
      .expect(400);
  });

  it("deletes a block and reorders remaining positions", async () => {
    const workout = await createMatiKubaAdam();
    const first = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: squat.id, setsCount: 3 })
      .expect(201);

    await asKuba()
      .delete(`/workouts/${workout.id}/blocks/${first.body.blocks[0].id}`)
      .expect(200);

    const full = await asMati().get(`/workouts/${workout.id}`).expect(200);
    expect(full.body.blocks).toHaveLength(1);
    expect(full.body.blocks[0].position).toBe(1);
    expect(full.body.blocks[0].exercises[0].exercise.id).toBe(squat.id);
  });

  it("moves a block to a new position and returns reordered blocks", async () => {
    const workout = await createMatiKubaAdam();
    await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: squat.id, setsCount: 3 })
      .expect(201);
    const third = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: dumbbell.id, setsCount: 3 })
      .expect(201);

    const moved = await asKuba()
      .patch(`/workouts/${workout.id}/blocks/${third.body.blocks[2].id}/position`)
      .send({ position: 1 })
      .expect(200);

    expect(moved.body.blocks.map((block: any) => block.position)).toEqual([1, 2, 3]);
    expect(moved.body.blocks[0].id).toBe(third.body.blocks[2].id);

    await asMati()
      .patch(`/workouts/${workout.id}/blocks/${third.body.blocks[2].id}/position`)
      .send({ position: 4 })
      .expect(400);
  });

  it("rejects non-participant access and mutations", async () => {
    const workout = await createMatiKubaAdam();
    await asPiotr().get(`/workouts/${workout.id}`).expect(403);
    await asPiotr()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(403);
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    await asPiotr().delete(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}`).expect(403);
  });

  it("completes workout and blocks further edits", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    const completed = await asKuba().post(`/workouts/${workout.id}/complete`).expect(201);
    expect(completed.body.status).toBe(WorkoutStatus.COMPLETED);
    expect(completed.body.completedAt).toBeTruthy();

    await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: squat.id, setsCount: 3 })
      .expect(400);
    await asKuba()
      .patch(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/exercise`)
      .send({ exerciseId: dumbbell.id })
      .expect(400);
    await asKuba()
      .patch(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/position`)
      .send({ position: 1 })
      .expect(400);
    await asKuba().delete(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}`).expect(400);
    await asMati()
      .post(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets`)
      .send({ reps: 8, weight: 80 })
      .expect(400);
  });

  it("only creator can remove workout", async () => {
    const workout = await createMatiKubaAdam();
    await asKuba().delete(`/workouts/${workout.id}`).expect(403);
    await asMati().delete(`/workouts/${workout.id}`).expect(204);
  });

  it("participant can leave workout and creator can discard without history", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    await asKuba()
      .post(`/workouts/${workout.id}/blocks/${block.body.blocks[0].id}/sets`)
      .send({ reps: 8, weight: 80 })
      .expect(201);

    await asKuba().post(`/workouts/${workout.id}/leave`).expect(204);
    const afterLeave = await asMati().get(`/workouts/${workout.id}`).expect(200);
    expect(afterLeave.body.participants.map((user: any) => user.id)).toEqual([
      mati.id,
      adam.id,
    ]);
    expect(
      afterLeave.body.blocks[0].exercises.some((item: any) => item.user.id === kuba.id),
    ).toBe(false);

    await asMati().delete(`/workouts/${workout.id}/discard`).expect(204);
    await asMati().get(`/workouts/${workout.id}`).expect(404);
    const list = await asMati().get("/workouts").expect(200);
    expect(list.body).toHaveLength(0);
  });

  it("rejects removed global exercise for new block but keeps history", async () => {
    const workout = await createMatiKubaAdam();
    const block = await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: bench.id, setsCount: 3 })
      .expect(201);
    service.markExerciseRemoved(bench.id);
    await asMati()
      .post(`/workouts/${workout.id}/exercises`)
      .send({ exerciseId: removedExercise.id, setsCount: 3 })
      .expect(400);
    const full = await asMati().get(`/workouts/${workout.id}`).expect(200);
    expect(full.body.blocks.find((item: any) => item.id === block.body.blocks[0].id)).toBeTruthy();
  });

  it("lists workouts with pagination headers and no blocks payload", async () => {
    await createMatiKubaAdam();
    const res = await asMati().get("/workouts?page=1&limit=20").expect(200);
    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body[0].blocks).toBeUndefined();
    expect(res.headers["x-page"]).toBe("1");
    expect(res.headers["x-total-count"]).toBe("1");
  });

  it("gateway joins participants and emits full workout updates", async () => {
    const emitted: any[] = [];
    const joined: string[] = [];
    const gateway = new WebsocketGateway({
      db: {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => [{ id: "participant" }],
            }),
          }),
        }),
      },
    } as any);
    gateway.server = {
      to: (room: string | string[]) => ({
        emit: (event: string, payload: any) => emitted.push({ room, event, payload }),
      }),
    } as any;
    await gateway.onWorkoutJoin(
      {
        user: { id: mati.id },
        join: async (room: string) => joined.push(room),
        emit: (event: string, payload: any) => emitted.push({ event, payload }),
      } as any,
      { workoutId: "workout-id" },
    );
    const workout = { id: "workout-id", blocks: [] };
    gateway.emitWorkoutUpdated("workout-id", workout, [mati.id, kuba.id]);

    expect(joined).toEqual(["workout:workout-id"]);
    expect(emitted.map((item) => item.event)).toEqual([
      "workout:joined",
      "workout:updated",
    ]);
    expect(emitted[1]).toEqual({
      room: ["workout:workout-id", `user:${mati.id}`, `user:${kuba.id}`],
      event: "workout:updated",
      payload: { workoutId: "workout-id", workout },
    });
  });

  it("gateway returns active workout and joins its room", async () => {
    const emitted: any[] = [];
    const joined: string[] = [];
    const gateway = new WebsocketGateway({ db: {} } as any, {
      getActive: async () => ({ id: "active-workout-id", blocks: [] }),
    } as any);

    await gateway.onWorkoutActive({
      user: { id: mati.id },
      join: async (room: string) => joined.push(room),
      emit: (event: string, payload: any) => emitted.push({ event, payload }),
    } as any);

    expect(joined).toEqual(["workout:active-workout-id"]);
    expect(emitted).toEqual([
      {
        event: "workout:active",
        payload: { id: "active-workout-id", blocks: [] },
      },
    ]);
  });

  it("gateway notifies participants when workout starts", async () => {
    const emitted: any[] = [];
    const gateway = new WebsocketGateway({ db: {} } as any);
    const workout = {
      id: "workout-id",
      participants: [mati, kuba, adam],
    };
    gateway.server = {
      to: (room: string | string[]) => ({
        emit: (event: string, payload: any) => emitted.push({ room, event, payload }),
      }),
    } as any;

    gateway.emitWorkoutUpdated(
      workout.id,
      workout,
      workout.participants.map((participant) => participant.id),
    );

    expect(emitted).toEqual([
      {
        room: [
          "workout:workout-id",
          `user:${mati.id}`,
          `user:${kuba.id}`,
          `user:${adam.id}`,
        ],
        event: "workout:updated",
        payload: { workoutId: "workout-id", workout },
      },
    ]);
  });

  it("gateway joins connected user room for workout start notifications", async () => {
    const token = new JwtService({ secret: "workouts-test-secret" }).sign({
      sub: kuba.id,
      type: "access",
    });
    const joined: string[] = [];
    const gateway = new WebsocketGateway({ db: {} } as any);

    await gateway.handleConnection({
      handshake: { auth: { token } },
      join: async (room: string) => joined.push(room),
      disconnect: jest.fn(),
    } as any);

    expect(joined).toEqual([`user:${kuba.id}`]);
  });

  it("gateway lets participant leave workout", async () => {
    const emitted: any[] = [];
    const left: string[] = [];
    const leave = jest.fn();
    const updatedWorkout = { id: "workout-id", participants: [mati, adam] };
    const gateway = new WebsocketGateway({ db: {} } as any, {
      getById: async () => ({ participants: [mati, kuba, adam] }),
      getSnapshot: async () => updatedWorkout,
      leave,
    } as any);
    gateway.server = {
      to: (room: string | string[]) => ({
        emit: (event: string, payload: any) => emitted.push({ room, event, payload }),
      }),
    } as any;

    await gateway.onWorkoutLeaveWorkout(
      {
        user: { id: kuba.id },
        leave: async (room: string) => left.push(room),
        emit: (event: string, payload: any) => emitted.push({ event, payload }),
      } as any,
      { workoutId: "workout-id" },
    );

    expect(leave).toHaveBeenCalledWith(kuba.id, "workout-id");
    expect(left).toEqual(["workout:workout-id"]);
    expect(emitted).toEqual([
      {
        room: [
          "workout:workout-id",
          `user:${mati.id}`,
          `user:${kuba.id}`,
          `user:${adam.id}`,
        ],
        event: "workout:updated",
        payload: { workoutId: "workout-id", workout: updatedWorkout },
      },
      {
        event: "workout:left-workout",
        payload: { workoutId: "workout-id" },
      },
    ]);
  });

  it("gateway completes workout", async () => {
    const emitted: any[] = [];
    const completedAt = new Date("2026-09-02T13:00:00.000Z");
    const updatedWorkout = {
      id: "workout-id",
      status: WorkoutStatus.COMPLETED,
      participants: [mati, kuba, adam],
    };
    const complete = jest.fn(async () => ({ completedAt }));
    const gateway = new WebsocketGateway({ db: {} } as any, {
      getById: async () => ({ participants: [mati, kuba, adam] }),
      getSnapshot: async () => updatedWorkout,
      complete,
    } as any);
    gateway.server = {
      to: (room: string | string[]) => ({
        emit: (event: string, payload: any) => emitted.push({ room, event, payload }),
      }),
    } as any;

    await gateway.onWorkoutComplete(
      {
        user: { id: mati.id },
        emit: (event: string, payload: any) => emitted.push({ event, payload }),
      } as any,
      { workoutId: "workout-id" },
    );

    expect(complete).toHaveBeenCalledWith(mati.id, "workout-id");
    expect(emitted).toEqual([
      {
        room: [
          "workout:workout-id",
          `user:${mati.id}`,
          `user:${kuba.id}`,
          `user:${adam.id}`,
        ],
        event: "workout:updated",
        payload: { workoutId: "workout-id", workout: updatedWorkout },
      },
      {
        event: "workout:complete-ok",
        payload: { workoutId: "workout-id", completedAt },
      },
    ]);
  });

  it("gateway reports missing active workout", async () => {
    const emitted: any[] = [];
    const gateway = new WebsocketGateway({ db: {} } as any, {
      getActive: async () => {
        throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
      },
    } as any);

    await gateway.onWorkoutActive({
      user: { id: mati.id },
      join: jest.fn(),
      emit: (event: string, payload: any) => emitted.push({ event, payload }),
    } as any);

    expect(emitted).toEqual([
      {
        event: "workout:active-not-found",
        payload: { code: ErrorCode.WORKOUT_NOT_FOUND },
      },
    ]);
  });

  it("gateway rejects non-participant room join", async () => {
    const emitted: any[] = [];
    const gateway = new WebsocketGateway({
      db: {
        select: () => ({
          from: () => ({
            where: () => ({
              limit: async () => [],
            }),
          }),
        }),
      },
    } as any);

    await gateway.onWorkoutJoin(
      {
        user: { id: piotr.id },
        join: jest.fn(),
        emit: (event: string, payload: any) => emitted.push({ event, payload }),
      } as any,
      { workoutId: "workout-id" },
    );

    expect(emitted).toEqual([
      {
        event: "workout:join-rejected",
        payload: { code: ErrorCode.WORKOUT_NOT_PARTICIPANT },
      },
    ]);
  });

  async function createMatiKubaAdam() {
    const res = await asMati()
      .post("/workouts")
      .send(createPayload([kuba.id, adam.id]))
      .expect(201);
    return res.body;
  }

  function asMati() {
    return authed(tokenMati);
  }

  function asKuba() {
    return authed(tokenKuba);
  }

  function asPiotr() {
    return authed(tokenPiotr);
  }

  function authed(token: string) {
    return {
      get: (url: string) =>
        request(app.getHttpServer()).get(url).set("Authorization", `Bearer ${token}`),
      post: (url: string) =>
        request(app.getHttpServer()).post(url).set("Authorization", `Bearer ${token}`),
      patch: (url: string) =>
        request(app.getHttpServer()).patch(url).set("Authorization", `Bearer ${token}`),
      delete: (url: string) =>
        request(app.getHttpServer()).delete(url).set("Authorization", `Bearer ${token}`),
    };
  }
});

function createWorkoutsServiceMock() {
  let rows: any[] = [];
  let pendingFriends = new Set<string>();
  let removedExercises = new Set<string>([removedExercise.id]);
  let nextWorkout = 1;
  let nextBlock = 1;
  let nextSet = 1;
  let templates: any[] = [];

  function emptySets(setsCount: number) {
    return Array.from({ length: setsCount }, (_, index) => ({
      id: `77777777-7777-4777-8777-${String(nextSet++).padStart(12, "0")}`,
      position: index + 1,
      reps: null,
      weight: null,
      durationSeconds: null,
      isWarming: false,
      createdAt: now,
      updatedAt: now,
    }));
  }


  return {
    reset: () => {
      rows = [];
      pendingFriends = new Set();
      removedExercises = new Set([removedExercise.id]);
      nextWorkout = 1;
      nextBlock = 1;
      nextSet = 1;
      templates = [];
    },
    markPending: (userId: string) => pendingFriends.add(userId),
    markExerciseRemoved: (exerciseId: string) => removedExercises.add(exerciseId),
    addTemplate: (id: string, userId: string, exerciseIds: string[]) => {
      templates.push({ id, userId, exerciseIds });
    },
    create: async (currentUserId: string, dto: any) => {
      const participantIds = dto.participants ?? [];
      validateParticipants(currentUserId, participantIds, pendingFriends);
      let templateExerciseIds: string[] = [];
      if (dto.templateId) {
        const template = templates.find(
          (item) => item.id === dto.templateId && item.userId === currentUserId,
        );
        if (!template) throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
        if (template.exerciseIds.some((exerciseId: string) => removedExercises.has(exerciseId))) {
          throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE, 400);
        }
        templateExerciseIds = template.exerciseIds;
      }
      if (rows.some((row) => row.status === WorkoutStatus.ACTIVE && row.participants.some((user: any) => [currentUserId, ...participantIds].includes(user.id)))) {
        throw new AppException(ErrorCode.WORKOUT_ACTIVE_ALREADY_EXISTS, 400);
      }
      const workout = {
        id: `ffffffff-ffff-4fff-8fff-${String(nextWorkout++).padStart(12, "0")}`,
        name: dto.name,
        createdBy: currentUserId,
        status: WorkoutStatus.ACTIVE,
        startedAt: now,
        completedAt: null,
        participants: [preview(currentUserId), ...participantIds.map(preview)],
        blocks: [],
      };
      workout.blocks = templateExerciseIds.map((exerciseId, index) => ({
        id: `eeeeeeee-eeee-4eee-8eee-${String(nextBlock++).padStart(12, "0")}`,
        position: index + 1,
        exercises: workout.participants.map((user: any) => ({
          user,
          exercise: getExercise(exerciseId),
          sets: emptySets(3),
          previousSets: findPreviousSets(rows, workout, user.id, exerciseId),
        })),
      }));
      rows.push(workout);
      return workout;
    },
    getActive: async (currentUserId: string) => {
      const workout = rows.find(
        (row) =>
          row.status === WorkoutStatus.ACTIVE &&
          row.participants.some((user: any) => user.id === currentUserId),
      );
      if (!workout) throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
      return workout;
    },
    list: async (currentUserId: string, query: any) => {
      const page = query.page ?? 1;
      const limit = query.limit ?? 20;
      const matches = rows.filter(
        (row) =>
          row.status !== WorkoutStatus.REMOVED &&
          row.participants.some((user: any) => user.id === currentUserId) &&
          (!query.status || row.status === query.status),
      );
      return {
        items: matches.slice((page - 1) * limit, page * limit).map((row) => ({
          id: row.id,
          status: row.status,
          startedAt: row.startedAt,
          completedAt: row.completedAt,
          participants: row.participants,
          blocksCount: row.blocks.length,
        })),
        meta: {
          page,
          limit,
          totalCount: matches.length,
          totalPages: Math.ceil(matches.length / limit),
        },
      };
    },
    getById: async (currentUserId: string, workoutId: string) => {
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      return workout;
    },
    getSnapshot: async (workoutId: string) =>
      rows.find((row) => row.id === workoutId && row.status !== WorkoutStatus.REMOVED) ?? null,
    addExerciseBlock: async (currentUserId: string, workoutId: string, exerciseId: string, setsCount: number) => {
      if (removedExercises.has(exerciseId)) {
        throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE, 400);
      }
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      ensureActive(workout);
      const block = {
        id: `eeeeeeee-eeee-4eee-8eee-${String(nextBlock++).padStart(12, "0")}`,
        position: workout.blocks.length + 1,
        exercises: workout.participants.map((user: any) => ({
          user,
          exercise: getExercise(exerciseId),
          sets: emptySets(setsCount),
          previousSets: findPreviousSets(rows, workout, user.id, exerciseId),
        })),
      };
      workout.blocks.push(block);
      return block;
    },
    getBlock: async (currentUserId: string, workoutId: string, blockId: string) => {
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      const block = workout.blocks.find((item: any) => item.id === blockId);
      if (!block) throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
      return block;
    },
    addSet: async (
      currentUserId: string,
      workoutId: string,
      blockId: string,
      dto: any,
    ) => {
      const assignment = getOwnAssignment(rows, currentUserId, workoutId, blockId);
      validateSetPayload(dto, assignment.exercise, false);
      const set = {
        id: `77777777-7777-4777-8777-${String(nextSet++).padStart(12, "0")}`,
        position: assignment.sets.length + 1,
        reps: dto.reps ?? null,
        weight: dto.weight ?? null,
        durationSeconds: dto.durationSeconds ?? null,
        isWarming: dto.isWarming ?? false,
        createdAt: now,
        updatedAt: now,
      };
      assignment.sets.push(set);
      return set;
    },
    updateSet: async (
      currentUserId: string,
      workoutId: string,
      blockId: string,
      setId: string,
      dto: any,
    ) => {
      const assignment = getOwnAssignment(rows, currentUserId, workoutId, blockId);
      const set = assignment.sets.find((item: any) => item.id === setId);
      if (!set) {
        ensureSetNotOwnedByAnotherParticipant(assignment.block, currentUserId, setId);
        throw new AppException(ErrorCode.WORKOUT_SET_NOT_FOUND, 404);
      }
      const merged = {
        reps: dto.reps ?? set.reps ?? undefined,
        weight: dto.weight ?? set.weight ?? undefined,
        durationSeconds: dto.durationSeconds ?? set.durationSeconds ?? undefined,
      };
      validateSetPayload(merged, assignment.exercise, true);
      set.reps = merged.reps ?? null;
      set.weight = merged.weight ?? null;
      set.durationSeconds = merged.durationSeconds ?? null;
      set.isWarming = dto.isWarming ?? set.isWarming;
      set.updatedAt = now;
      return set;
    },
    deleteSet: async (
      currentUserId: string,
      workoutId: string,
      blockId: string,
      setId: string,
    ) => {
      const assignment = getOwnAssignment(rows, currentUserId, workoutId, blockId);
      const setIndex = assignment.sets.findIndex((item: any) => item.id === setId);
      if (setIndex === -1) {
        ensureSetNotOwnedByAnotherParticipant(assignment.block, currentUserId, setId);
        throw new AppException(ErrorCode.WORKOUT_SET_NOT_FOUND, 404);
      }
      assignment.sets.splice(setIndex, 1);
      assignment.sets.forEach((set: any, index: number) => {
        set.position = index + 1;
      });
      return assignment.sets;
    },
    moveBlock: async (
      currentUserId: string,
      workoutId: string,
      blockId: string,
      position: number,
    ) => {
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      ensureActive(workout);
      const blockIndex = workout.blocks.findIndex((item: any) => item.id === blockId);
      if (blockIndex === -1) {
        throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
      }
      if (position > workout.blocks.length) {
        throw new AppException(ErrorCode.WORKOUT_BLOCK_POSITION_INVALID, 400);
      }

      const [block] = workout.blocks.splice(blockIndex, 1);
      workout.blocks.splice(position - 1, 0, block);
      workout.blocks.forEach((item: any, index: number) => {
        item.position = index + 1;
      });
      return workout.blocks;
    },
    changeOwnBlockExercise: async (
      currentUserId: string,
      workoutId: string,
      blockId: string,
      exerciseId: string,
    ) => {
      if (removedExercises.has(exerciseId)) {
        throw new AppException(ErrorCode.WORKOUT_EXERCISE_NOT_AVAILABLE, 400);
      }
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      ensureActive(workout);
      const block = workout.blocks.find((item: any) => item.id === blockId);
      if (!block) throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
      const assignment = block.exercises.find((item: any) => item.user.id === currentUserId);
      if (assignment.sets.some(hasSetValues)) {
        throw new AppException(ErrorCode.WORKOUT_EXERCISE_HAS_SETS, 400);
      }
      assignment.exercise = getExercise(exerciseId);
      return block;
    },
    removeBlock: async (currentUserId: string, workoutId: string, blockId: string) => {
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      ensureActive(workout);
      const blockIndex = workout.blocks.findIndex((item: any) => item.id === blockId);
      if (blockIndex === -1) {
        throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
      }
      workout.blocks.splice(blockIndex, 1);
      workout.blocks.forEach((block: any, index: number) => {
        block.position = index + 1;
      });
    },
    complete: async (currentUserId: string, workoutId: string) => {
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      ensureActive(workout);
      workout.status = WorkoutStatus.COMPLETED;
      workout.completedAt = now;
      return workout;
    },
    leave: async (currentUserId: string, workoutId: string) => {
      const workout = findWorkout(rows, workoutId);
      ensureParticipant(workout, currentUserId);
      ensureActive(workout);
      workout.participants = workout.participants.filter((user: any) => user.id !== currentUserId);
      workout.blocks.forEach((block: any) => {
        block.exercises = block.exercises.filter((item: any) => item.user.id !== currentUserId);
      });
      if (workout.participants.length === 0) {
        rows = rows.filter((row) => row.id !== workoutId);
      }
    },
    discard: async (currentUserId: string, workoutId: string) => {
      const workout = findWorkout(rows, workoutId);
      if (workout.createdBy !== currentUserId) {
        throw new AppException(ErrorCode.WORKOUT_NOT_CREATOR, 403);
      }
      ensureActive(workout);
      rows = rows.filter((row) => row.id !== workoutId);
    },
    remove: async (currentUserId: string, workoutId: string) => {
      const workout = findWorkout(rows, workoutId);
      if (workout.createdBy !== currentUserId) {
        throw new AppException(ErrorCode.WORKOUT_NOT_CREATOR, 403);
      }
      workout.status = WorkoutStatus.REMOVED;
    },
  };
}

function createPayload(participants: string[] = [], templateIdValue?: string) {
  return {
    name: "Push day",
    participants,
    ...(templateIdValue ? { templateId: templateIdValue } : {}),
  };
}

function validateParticipants(
  currentUserId: string,
  participantIds: string[],
  pendingFriends: Set<string>,
) {
  if (participantIds.includes(currentUserId)) {
    throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_INVALID, 400);
  }
  if (new Set(participantIds).size !== participantIds.length) {
    throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_DUPLICATE, 400);
  }
  for (const id of participantIds) {
    if (!users.find((user) => user.id === id)) {
      throw new AppException(ErrorCode.USER_NOT_FOUND, 404);
    }
    if (pendingFriends.has(id) || id === piotr.id) {
      throw new AppException(ErrorCode.WORKOUT_PARTICIPANT_NOT_FRIEND, 400);
    }
  }
}

function findWorkout(rows: any[], workoutId: string) {
  const workout = rows.find((row) => row.id === workoutId && row.status !== WorkoutStatus.REMOVED);
  if (!workout) throw new AppException(ErrorCode.WORKOUT_NOT_FOUND, 404);
  return workout;
}

function ensureParticipant(workout: any, userId: string) {
  if (!workout.participants.some((user: any) => user.id === userId)) {
    throw new AppException(ErrorCode.WORKOUT_NOT_PARTICIPANT, 403);
  }
}

function ensureActive(workout: any) {
  if (workout.status !== WorkoutStatus.ACTIVE) {
    throw new AppException(ErrorCode.WORKOUT_NOT_ACTIVE, 400);
  }
}

function hasSetValues(set: { reps: number | null; weight: number | null; durationSeconds: number | null }) {
  return set.reps !== null || set.weight !== null || set.durationSeconds !== null;
}

function findPreviousSets(
  rows: any[],
  currentWorkout: any,
  userId: string,
  exerciseId: string,
) {
  const previousWorkout = [...rows]
    .reverse()
    .find(
      (workout) =>
        workout !== currentWorkout &&
        workout.status === WorkoutStatus.COMPLETED &&
        workout.participants.some((user: any) => user.id === userId) &&
        workout.blocks.some((block: any) =>
          block.exercises.some(
            (assignment: any) =>
              assignment.user.id === userId &&
              assignment.exercise.id === exerciseId &&
              assignment.sets.some(hasSetValues),
          ),
        ),
    );

  if (!previousWorkout) return [];

  return previousWorkout.blocks.flatMap((block: any) =>
    block.exercises
      .filter(
        (assignment: any) =>
          assignment.user.id === userId && assignment.exercise.id === exerciseId,
      )
      .flatMap((assignment: any) => assignment.sets.filter(hasSetValues)),
  );
}

function getOwnAssignment(
  rows: any[],
  currentUserId: string,
  workoutId: string,
  blockId: string,
) {
  const workout = findWorkout(rows, workoutId);
  ensureParticipant(workout, currentUserId);
  ensureActive(workout);
  const block = workout.blocks.find((item: any) => item.id === blockId);
  if (!block) throw new AppException(ErrorCode.WORKOUT_BLOCK_NOT_FOUND, 404);
  const assignment = block.exercises.find((item: any) => item.user.id === currentUserId);
  if (!assignment) {
    throw new AppException(ErrorCode.WORKOUT_BLOCK_EXERCISE_NOT_FOUND, 404);
  }
  return { ...assignment, block };
}

function ensureSetNotOwnedByAnotherParticipant(
  block: any,
  currentUserId: string,
  setId: string,
) {
  const belongsToAnotherParticipant = block.exercises.some(
    (assignment: any) =>
      assignment.user.id !== currentUserId &&
      assignment.sets.some((set: any) => set.id === setId),
  );
  if (belongsToAnotherParticipant) {
    throw new AppException(ErrorCode.WORKOUT_SET_NOT_OWNER, 403);
  }
}

function validateSetPayload(dto: any, item: any, allowPartial: boolean) {
  if (item.isCardio) {
    if (dto.reps !== undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_REPS_NOT_ALLOWED, 400);
    }
    if (dto.weight !== undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_WEIGHT_NOT_ALLOWED, 400);
    }
    if (!allowPartial && dto.durationSeconds === undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_INVALID_DURATION, 400);
    }
    return;
  }

  if (item.isBodyweight) {
    if (dto.weight !== undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_WEIGHT_NOT_ALLOWED, 400);
    }
    if (dto.durationSeconds !== undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_DURATION_NOT_ALLOWED, 400);
    }
    if (!allowPartial && dto.reps === undefined) {
      throw new AppException(ErrorCode.WORKOUT_SET_INVALID_REPS, 400);
    }
    return;
  }

  if (dto.durationSeconds !== undefined) {
    throw new AppException(ErrorCode.WORKOUT_SET_DURATION_NOT_ALLOWED, 400);
  }
  if (!allowPartial && dto.reps === undefined) {
    throw new AppException(ErrorCode.WORKOUT_SET_INVALID_REPS, 400);
  }
  if (!allowPartial && dto.weight === undefined) {
    throw new AppException(ErrorCode.WORKOUT_SET_INVALID_WEIGHT, 400);
  }
}

const users = [mati, kuba, adam, piotr];

function preview(userId: string) {
  return users.find((user) => user.id === userId);
}

function exercise(
  id: string,
  nameEn: string,
  isRemoved: boolean,
  isBodyweight = false,
  isCardio = false,
) {
  return {
    id,
    namePl: nameEn,
    nameEn,
    bodyPart: "CHEST",
    isBodyweight,
    isCardio,
    isRemoved,
  };
}

function getExercise(id: string) {
  return [bench, squat, dumbbell, pullup, run, removedExercise].find(
    (item) => item.id === id,
  );
}
