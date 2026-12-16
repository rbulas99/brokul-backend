import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import * as request from "supertest";
import { JwtService } from "@nestjs/jwt";
import { AppModule } from "../src/app.module";
import { AppException } from "../src/common/errors/app.exception";
import { ErrorCode } from "../src/common/errors/error-codes";
import { DatabaseService } from "../src/database/database.service";
import { WorkoutTemplatesService } from "../src/workout-templates/workout-templates.service";

const mati = { id: "11111111-1111-4111-8111-111111111111" };
const kuba = { id: "22222222-2222-4222-8222-222222222222" };
const bench = exercise("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", "Bench Press");
const squat = exercise("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", "Squat");
const row = exercise("cccccccc-cccc-4ccc-8ccc-cccccccccccc", "Row");
const removed = exercise("dddddddd-dddd-4ddd-8ddd-dddddddddddd", "Removed", true);
const now = new Date("2026-09-03T12:00:00.000Z");

describe("Workout templates (e2e)", () => {
  let app: INestApplication;
  let tokenMati: string;
  let tokenKuba: string;
  const service = { ...createTemplatesServiceMock(), fromWorkout: jest.fn() };

  beforeAll(async () => {
    process.env.JWT_ACCESS_SECRET = "templates-test-secret";
    const jwt = new JwtService({ secret: "templates-test-secret" });
    tokenMati = jwt.sign({ sub: mati.id, type: "access" });
    tokenKuba = jwt.sign({ sub: kuba.id, type: "access" });

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DatabaseService)
      .useValue({ pool: { query: async () => ({ rows: [{ ok: 1 }] }) } })
      .overrideProvider(WorkoutTemplatesService)
      .useValue(service)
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

  it("validates the workout source and creates the copy for the signed-in user", async () => {
    const path = "/workout-templates/from-workout";
    const source = { workoutId: bench.id, participantId: kuba.id };
    await asMati().post(path).send({ ...source, name: "  " }).expect(400);
    await asMati().post(path).send({ ...source, participantId: "bad", name: "A" }).expect(400);
    service.fromWorkout.mockResolvedValueOnce({ name: "Plan", isShared: false });
    await asMati().post(path).send({ ...source, name: " Plan " }).expect(201);
    expect(service.fromWorkout).toHaveBeenCalledWith(mati.id, { ...source, name: "Plan" });
  });

  it("creates, lists, updates and deletes workout templates", async () => {
    const created = await asMati()
      .post("/workout-templates")
      .send({
        name: "Push day",
        description: "Chest focus",
        exercises: [{ exerciseId: bench.id }, { exerciseId: squat.id }],
      })
      .expect(201);

    expect(created.body.name).toBe("Push day");
    expect(created.body.exercises.map((item: any) => item.position)).toEqual([1, 2]);

    const list = await asMati().get("/workout-templates?page=1&limit=20").expect(200);
    expect(list.body[0]).toMatchObject({
      id: created.body.id,
      exercisesCount: 2,
    });
    expect(list.headers["x-total-count"]).toBe("1");

    const updated = await asMati()
      .patch(`/workout-templates/${created.body.id}`)
      .send({ name: "Upper day", description: null })
      .expect(200);
    expect(updated.body).toMatchObject({ name: "Upper day", description: null });

    await asKuba().get(`/workout-templates/${created.body.id}`).expect(404);
    await asMati().delete(`/workout-templates/${created.body.id}`).expect(204);
    await asMati().get(`/workout-templates/${created.body.id}`).expect(404);
  });

  it("validates set counts on create, append and independent edits", async () => {
    const template = await createTemplate();
    const path = `/workout-templates/${template.id}/exercises`;
    const item = template.exercises[0];
    const updated = await asMati().patch(`${path}/${item.id}`).send({ setsCount: 5 }).expect(200);
    expect(updated.body).toMatchObject({ setsCount: 5, exercise: { id: item.exercise.id } });
    for (const setsCount of [0, 51, 2.5, null]) {
      const exercises = [{ exerciseId: bench.id, setsCount }];
      await asMati().post("/workout-templates").send({ name: "Test", exercises }).expect(400);
      await asMati().post(path).send(exercises).expect(400);
      await asMati().patch(`${path}/${item.id}`).send({ setsCount }).expect(400);
    }
    await asMati().patch(`${path}/${item.id}`).send({}).expect(400);
  });

  it("manages template exercises and reorders positions", async () => {
    const template = await createTemplate();
    const addedValid = await asMati()
      .post(`/workout-templates/${template.id}/exercises`)
      .send([{ exerciseId: row.id }])
      .expect(201);
    expect(addedValid.body).toHaveLength(1);
    const third = addedValid.body[0];
    expect(third.position).toBe(3);

    const changed = await asMati()
      .patch(`/workout-templates/${template.id}/exercises/${third.id}`)
      .send({ exerciseId: bench.id })
      .expect(200);
    expect(changed.body.exercise.id).toBe(bench.id);

    const moved = await asMati()
      .patch(`/workout-templates/${template.id}/exercises/${third.id}/position`)
      .send({ position: 1 })
      .expect(200);
    expect(moved.body.map((item: any) => item.position)).toEqual([1, 2, 3]);
    expect(moved.body[0].id).toBe(third.id);

    await asMati()
      .patch(`/workout-templates/${template.id}/exercises/${third.id}/position`)
      .send({ position: 4 })
      .expect(400);

    await asMati()
      .delete(`/workout-templates/${template.id}/exercises/${third.id}`)
      .expect(204);
    const afterDelete = await asMati().get(`/workout-templates/${template.id}`).expect(200);
    expect(afterDelete.body.exercises.map((item: any) => item.position)).toEqual([1, 2]);
  });

  it("removes template exercise by exercise id", async () => {
    const template = await createTemplate();
    await asMati()
      .post(`/workout-templates/${template.id}/exercises`)
      .send([{ exerciseId: row.id }])
      .expect(201);

    await asMati().delete(`/workout-templates/${template.id}/exercises/${row.id}`).expect(204);

    const afterDelete = await asMati().get(`/workout-templates/${template.id}`).expect(200);
    expect(afterDelete.body.exercises.map((item: any) => item.exercise.id)).toEqual([
      bench.id,
      squat.id,
    ]);
    expect(afterDelete.body.exercises.map((item: any) => item.position)).toEqual([1, 2]);
  });

  it("moves template exercise by exercise id", async () => {
    const template = await createTemplate();

    const moved = await asMati()
      .patch(`/workout-templates/${template.id}/exercises/${squat.id}/position`)
      .send({ position: 1 })
      .expect(200);

    expect(moved.body.map((item: any) => item.exercise.id)).toEqual([
      squat.id,
      bench.id,
    ]);
    expect(moved.body.map((item: any) => item.position)).toEqual([1, 2]);
  });

  it("rejects removed exercises in templates", async () => {
    await asMati()
      .post("/workout-templates")
      .send({ name: "Bad", exercises: [{ exerciseId: removed.id }] })
      .expect(400);
  });

  async function createTemplate() {
    const res = await asMati()
      .post("/workout-templates")
      .send({
        name: "Legs",
        exercises: [{ exerciseId: bench.id }, { exerciseId: squat.id }],
      })
      .expect(201);
    return res.body;
  }

  function asMati() {
    return authed(tokenMati);
  }

  function asKuba() {
    return authed(tokenKuba);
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

function createTemplatesServiceMock() {
  let templates: any[] = [];
  let nextTemplate = 1;
  let nextTemplateExercise = 1;

  return {
    reset: () => {
      templates = [];
      nextTemplate = 1;
      nextTemplateExercise = 1;
    },
    list: async (currentUserId: string, query: any) => {
      const page = query.page ?? 1;
      const limit = query.limit ?? 20;
      const matches = templates.filter(
        (template) =>
          template.userId === currentUserId &&
          (!query.search ||
            template.name.toLowerCase().includes(query.search.toLowerCase())),
      );
      return {
        items: matches.slice((page - 1) * limit, page * limit).map((template) => ({
          id: template.id,
          name: template.name,
          description: template.description,
          exercisesCount: template.exercises.length,
          createdAt: template.createdAt,
          updatedAt: template.updatedAt,
        })),
        meta: {
          page,
          limit,
          totalCount: matches.length,
          totalPages: Math.ceil(matches.length / limit),
        },
      };
    },
    create: async (currentUserId: string, dto: any) => {
      ensureExercisesAvailable(dto.exercises?.map((item: any) => item.exerciseId) ?? []);
      const template = {
        id: `99999999-9999-4999-8999-${String(nextTemplate++).padStart(12, "0")}`,
        userId: currentUserId,
        name: dto.name.trim(),
        description: dto.description?.trim() || null,
        exercises: (dto.exercises ?? []).map((item: any, index: number) =>
          templateExercise(item.exerciseId, index + 1, item.setsCount),
        ),
        createdAt: now,
        updatedAt: now,
      };
      templates.push(template);
      return publicTemplate(template);
    },
    getById: async (currentUserId: string, templateId: string) =>
      publicTemplate(findOwnedTemplate(templates, currentUserId, templateId)),
    update: async (currentUserId: string, templateId: string, dto: any) => {
      const template = findOwnedTemplate(templates, currentUserId, templateId);
      if (dto.name !== undefined) template.name = dto.name.trim();
      if (dto.description !== undefined) {
        template.description = dto.description?.trim() || null;
      }
      template.updatedAt = now;
      return publicTemplate(template);
    },
    remove: async (currentUserId: string, templateId: string) => {
      findOwnedTemplate(templates, currentUserId, templateId);
      templates = templates.filter((template) => template.id !== templateId);
    },
    addExercises: async (currentUserId: string, templateId: string, dto: any[]) => {
      const exerciseIds = dto.map((item) => item.exerciseId);
      ensureExercisesAvailable(exerciseIds);
      const template = findOwnedTemplate(templates, currentUserId, templateId);
      const items = exerciseIds.map((exerciseId, index) =>
        templateExercise(exerciseId, template.exercises.length + index + 1, dto[index].setsCount),
      );
      template.exercises.push(...items);
      return items;
    },
    updateExercise: async (
      currentUserId: string,
      templateId: string,
      templateExerciseId: string,
      exerciseId?: string,
      setsCount?: number,
    ) => {
      if (exerciseId) ensureExercisesAvailable([exerciseId]);
      const template = findOwnedTemplate(templates, currentUserId, templateId);
      const item = findTemplateExercise(template, templateExerciseId);
      if (exerciseId) item.exercise = getExercise(exerciseId);
      if (setsCount !== undefined) item.setsCount = setsCount;
      return item;
    },
    moveExercise: async (
      currentUserId: string,
      templateId: string,
      templateExerciseIdOrExerciseId: string,
      position: number,
    ) => {
      const template = findOwnedTemplate(templates, currentUserId, templateId);
      const itemIndex = template.exercises.findIndex(
        (item: any) =>
          item.id === templateExerciseIdOrExerciseId ||
          item.exercise.id === templateExerciseIdOrExerciseId,
      );
      if (itemIndex === -1) {
        throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_FOUND, 404);
      }
      if (position > template.exercises.length) {
        throw new AppException(ErrorCode.WORKOUT_TEMPLATE_POSITION_INVALID, 400);
      }
      const [item] = template.exercises.splice(itemIndex, 1);
      template.exercises.splice(position - 1, 0, item);
      template.exercises.forEach((entry: any, index: number) => {
        entry.position = index + 1;
      });
      return template.exercises;
    },
    removeExercise: async (
      currentUserId: string,
      templateId: string,
      templateExerciseIdOrExerciseId: string,
    ) => {
      const template = findOwnedTemplate(templates, currentUserId, templateId);
      const item = findTemplateExerciseForRemoval(
        template,
        templateExerciseIdOrExerciseId,
      );
      template.exercises = template.exercises.filter(
        (entry: any) => entry.id !== item.id,
      );
      template.exercises.forEach((entry: any, index: number) => {
        entry.position = index + 1;
      });
    },
  };

  function templateExercise(exerciseId: string, position: number, setsCount = 3) {
    return {
      id: `88888888-8888-4888-8888-${String(nextTemplateExercise++).padStart(12, "0")}`,
      position,
      setsCount,
      exercise: getExercise(exerciseId),
      createdAt: now,
      updatedAt: now,
    };
  }
}

function findOwnedTemplate(templates: any[], currentUserId: string, templateId: string) {
  const template = templates.find(
    (item) => item.id === templateId && item.userId === currentUserId,
  );
  if (!template) throw new AppException(ErrorCode.WORKOUT_TEMPLATE_NOT_FOUND, 404);
  return template;
}

function findTemplateExercise(template: any, templateExerciseId: string) {
  const item = template.exercises.find((entry: any) => entry.id === templateExerciseId);
  if (!item) {
    throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_FOUND, 404);
  }
  return item;
}

function findTemplateExerciseForRemoval(
  template: any,
  templateExerciseIdOrExerciseId: string,
) {
  const item = template.exercises.find(
    (entry: any) =>
      entry.id === templateExerciseIdOrExerciseId ||
      entry.exercise.id === templateExerciseIdOrExerciseId,
  );
  if (!item) {
    throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_FOUND, 404);
  }
  return item;
}

function publicTemplate(template: any) {
  return {
    id: template.id,
    name: template.name,
    description: template.description,
    exercises: template.exercises,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
  };
}

function ensureExercisesAvailable(exerciseIds: string[]) {
  const uniqueIds = Array.from(new Set(exerciseIds));
  for (const exerciseId of uniqueIds) {
    const item = getExercise(exerciseId);
    if (!item) throw new AppException(ErrorCode.EXERCISE_NOT_FOUND, 404);
    if (item.isRemoved) {
      throw new AppException(ErrorCode.WORKOUT_TEMPLATE_EXERCISE_NOT_AVAILABLE, 400);
    }
  }
}

function exercise(id: string, nameEn: string, isRemoved = false) {
  return {
    id,
    namePl: nameEn,
    nameEn,
    bodyPart: "CHEST",
    isBodyweight: false,
    isCardio: false,
    isRemoved,
  };
}

function getExercise(id: string) {
  return [bench, squat, row, removed].find((item) => item.id === id);
}
