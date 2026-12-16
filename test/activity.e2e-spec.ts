import { execFileSync } from "child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { DashboardService } from "../src/dashboard/dashboard.service";
import { DatabaseService } from "../src/database/database.service";
import { ExercisesService } from "../src/exercises/exercises.service";
import { ProfileService } from "../src/profile/profile.service";
import { WorkoutsService } from "../src/workouts/workouts.service";

// npm run test:postgres requires initdb and pg_ctl. Never use the application's database.
const postgres = process.env.TEST_POSTGRES === "1" ? describe : describe.skip;
postgres("Workout history and dashboard (PostgreSQL)", () => {
  let directory: string;
  let pool: Pool;
  let workouts: WorkoutsService;
  let exercises: ExercisesService;
  let dashboard: DashboardService;
  let profile: ProfileService;
  let viewer: string,
    friend: string,
    lift: string,
    older: string,
    newer: string;

  async function insert(query: string, ...params: unknown[]): Promise<string> {
    return (await pool.query(query + " RETURNING id", params)).rows[0].id;
  }

  async function workout(owner: string, name: string, age: number | null) {
    const id = await insert(
      `INSERT INTO workouts(created_by, name, status, started_at, completed_at)
      VALUES ($1, $2, $3, now() - interval '1 hour' - $4 * interval '1 day',
        now() - $4 * interval '1 day')`,
      owner,
      name,
      age === null ? "ACTIVE" : "COMPLETED",
      age,
    );
    await insert(
      "INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2)",
      id,
      owner,
    );
    return id;
  }

  async function block(id: string, exercise: string, position = 1) {
    const blockId = await insert(
      "INSERT INTO workout_blocks(workout_id,position) VALUES ($1,$2)",
      id,
      position,
    );
    const assignment = await insert(
      `INSERT INTO workout_block_exercises(block_id,user_id,exercise_id)
      VALUES ($1,$2,$3)`,
      blockId,
      friend,
      exercise,
    );
    return { blockId, assignment };
  }

  beforeAll(async () => {
    directory = mkdtempSync("/tmp/activity-");
    execFileSync("initdb", [
      "-D",
      directory,
      "-A",
      "trust",
      "--no-locale",
      "-E",
      "UTF8",
    ]);
    execFileSync("pg_ctl", [
      "-D",
      directory,
      "-l",
      directory + "/log",
      "-o",
      `-k ${directory} -c listen_addresses=''`,
      "-w",
      "start",
    ]);
    pool = new Pool({
      host: directory,
      database: "postgres",
      user: process.env.USER,
    });
    const db = { db: drizzle(pool), pool } as DatabaseService;
    workouts = new WorkoutsService(db);
    exercises = new ExercisesService(db);
    dashboard = new DashboardService(db, exercises);
    profile = new ProfileService(db);
    for (const file of readdirSync("migrations")
      .filter((f) => f.endsWith(".sql"))
      .sort()) {
      await pool.query(readFileSync("migrations/" + file, "utf8"));
    }
    const user = (name: string) =>
      insert(
        `INSERT INTO users(username,username_ci,email,email_ci,password_hash)
      VALUES ($1::text,$1::text,$1::text,$1::text,'x')`,
        name,
      );
    viewer = await user("viewer");
    friend = await user("friend");
    await insert(
      "INSERT INTO friendships(sender_id,receiver_id,status) VALUES ($1,$2,'ACCEPTED')",
      viewer,
      friend,
    );
    lift = await insert(
      "INSERT INTO exercises(name_pl,name_en,body_part) VALUES ('x','x','BACK')",
    );
    await workout(viewer, "mine", 0);
    older = await workout(friend, "secret1", 2);
    newer = await workout(friend, "secret2", 1);
    for (const id of [older, newer]) {
      const { assignment } = await block(id, lift);
      await pool.query(
        `INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,weight,is_warming)
        VALUES ($1,1,5,100,true),($1,2,5,$2,false),($1,3,5,$2,false)`,
        [assignment, id === older ? 10 : 20],
      );
    }
  }, 30000);

  afterAll(async () => {
    if (pool) {
      await pool.end();
      execFileSync("pg_ctl", ["-D", directory, "-m", "fast", "-w", "stop"]);
    }
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it("uses the same historical records for details, previous sets and paged history", async () => {
    const flags = (sets: { isPb: boolean }[]) => sets.map((s) => s.isPb);
    const first = await workouts.getById(friend, older);
    const second = await workouts.getById(friend, newer);
    const history = await exercises.history(friend, lift, {
      limit: 1,
      page: 2,
    });
    expect(history.items[0].workoutId).toBe(older);
    for (const sets of [
      history.items[0].sets,
      first.blocks[0].exercises[0].sets,
      second.blocks[0].exercises[0].previousSets,
    ]) {
      expect(flags(sets)).toEqual([false, true, false]);
    }
  });

  it("honors visibility for both events and ranking without skipping page boundaries", async () => {
    const visible = await dashboard.list(viewer, {});
    expect(visible.items.find((i) => i.ranking)?.ranking[0].weight).toBe(20);
    expect(
      visible.items.filter((i) => i.workout).map((i) => i.workout.name),
    ).toEqual(["secret2", "secret2", "secret1", "secret1"]);
    expect(visible.items.map((i) => i.type)).toEqual([
      "weeklySummary",
      "friendWorkoutCompleted",
      "friendPersonalBest",
      "friendWorkoutCompleted",
      "exerciseRanking",
      "friendPersonalBest",
    ]);
    expect(visible.items[1].workout).toMatchObject({
      name: "secret2",
      exerciseCount: 1,
      durationSeconds: 3600,
    });
    await profile.updateProfile(friend, { showWorkoutNamesToFriends: false });
    const pages = await Promise.all(
      [1, 2, 3].map((page) => dashboard.list(viewer, { page, limit: 2 })),
    );
    expect(pages.map((p) => p.meta.totalCount)).toEqual([6, 6, 6]);
    const items = pages.flatMap((p) => p.items);
    expect(items.map((i) => [i.type, i.workout?.id])).toEqual(
      visible.items.map((i) => [i.type, i.workout?.id]),
    );
    expect(items.filter((i) => i.workout).map((i) => i.workout.name)).toEqual(
      Array(4).fill("Trening"),
    );
    expect(JSON.stringify(items)).not.toContain("secret");
  });

  it("returns current avatar paths for personal bests and every ranking entry", async () => {
    const path = "/uploads/avatars/friend.jpg";
    try {
      for (const avatar of [path, null]) {
        await pool.query("UPDATE users SET avatar_url = $1 WHERE id = $2", [avatar, friend]);
        const { items } = await dashboard.list(viewer, {});
        const expected = avatar ?? "/assets/default-avatar.png";
        const records = items.filter((item) => item.type === "friendPersonalBest");
        expect(records.map((item) => item.friend.avatarUrl)).toEqual([expected, expected]);
        expect(items.flatMap((item) => item.ranking ?? [])).toEqual([
          expect.objectContaining({ userId: friend, avatarUrl: expected }),
        ]);
      }
    } finally {
      await pool.query("UPDATE users SET avatar_url = NULL WHERE id = $1", [friend]);
    }
  });

  it("cycles rankings at global slots 5, 10 and 15 across uneven pages", async () => {
    const ids: string[] = [];
    try {
      for (let day = 3; day <= 9; day++) {
        ids.push(await workout(friend, "extra", day));
      }
      const secondLift = await insert(
        "INSERT INTO exercises(name_pl,name_en,body_part) VALUES ('y','y','BACK')",
      );
      const { assignment } = await block(ids[0], secondLift);
      await insert(
        `INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,weight)
        VALUES ($1,1,5,15)`,
        assignment,
      );
      await pool.query("UPDATE workouts SET started_at = NULL WHERE id = $1", [
        ids[1],
      ]);
      const pages = await Promise.all(
        [1, 2, 3, 4].map((page) => dashboard.list(viewer, { page, limit: 4 })),
      );
      const items = pages.flatMap((p) => p.items);
      expect(pages.map((p) => p.meta.totalCount)).toEqual([16, 16, 16, 16]);
      expect(
        items.flatMap((item, index) => (item.ranking ? [index + 1] : [])),
      ).toEqual([5, 10, 15]);
      expect(new Set([items[4].exercise.id, items[9].exercise.id])).toEqual(
        new Set([lift, secondLift]),
      );
      expect(items[14].exercise.id).toBe(items[4].exercise.id);
      expect(items.find((i) => i.workout?.id === ids[1]).workout).toMatchObject(
        {
          exerciseCount: 0,
          durationSeconds: null,
        },
      );
      const times = items
        .filter((i) => !i.ranking)
        .map((i) => i.occurredAt.getTime());
      expect(times).toEqual([...times].sort((a, b) => b - a));
    } finally {
      await pool.query("DELETE FROM workouts WHERE id = ANY($1::uuid[])", [
        ids,
      ]);
    }
  });

  it("compares recent records against results older than 30 days", async () => {
    const baseline = await workout(friend, "baseline", 40);
    try {
      const { assignment } = await block(baseline, lift);
      await insert(
        `INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,weight)
        VALUES ($1,1,5,15)`,
        assignment,
      );
      const feed = await dashboard.list(viewer, {});
      expect(feed.items.filter((i) => i.set).map((i) => i.set.weight)).toEqual([
        20,
      ]);
      const page = await exercises.history(friend, lift, { limit: 1, page: 2 });
      expect(page.items[0].sets.every((s) => !s.isPb)).toBe(true);
    } finally {
      await pool.query("DELETE FROM workouts WHERE id = $1", [baseline]);
    }
  });

  it("recalculates records within each mutation and across blocks", async () => {
    const id = await workout(friend, "active", null);
    const { blockId } = await block(id, lift);
    const add = (weight: number) =>
      workouts.addSet(friend, id, blockId, { reps: 5, weight });
    const first = await add(30);
    expect(first.isPb).toBe(true);
    expect((await add(25)).isPb).toBe(false);
    expect(
      (await workouts.updateSet(friend, id, blockId, first.id, { weight: 35 }))
        .isPb,
    ).toBe(true);
    const remaining = await workouts.deleteSet(friend, id, blockId, first.id);
    expect(remaining[0].isPb).toBe(true);
    const next = await block(id, lift, 2);
    expect(
      (await workouts.addSet(friend, id, next.blockId, { reps: 5, weight: 25 }))
        .isPb,
    ).toBe(false);
    const snapshot = await workouts.getSnapshot(id);
    expect(snapshot.blocks.map((b) => b.exercises[0].sets[0].isPb)).toEqual([
      true,
      false,
    ]);
  });

  it("keeps cardio and bodyweight sets without awarding records", async () => {
    for (const [position, cardio] of [
      [2, true],
      [3, false],
    ] as const) {
      const exercise = await insert(
        `INSERT INTO exercises(name_pl,name_en,body_part,is_cardio,is_bodyweight)
        VALUES ($1,$1,'OTHER',$2,$3)`,
        String(position),
        cardio,
        !cardio,
      );
      const { assignment } = await block(older, exercise, position);
      await insert(
        `INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,duration_seconds)
        VALUES ($1,1,$2,$3)`,
        assignment,
        cardio ? null : 10,
        cardio ? 60 : null,
      );
      const history = await exercises.history(friend, exercise, {});
      expect(history.items[0].sets[0]).toMatchObject({
        isPb: false,
        weight: null,
        reps: cardio ? null : 10,
        durationSeconds: cardio ? 60 : null,
      });
    }
  });

  it("shows a private note only in the next completed matching workout", async () => {
    const exerciseId = await insert(
      "INSERT INTO exercises(name_pl,name_en,body_part) VALUES ('note','note','BACK')",
    );
    async function session(exercise = exerciseId) {
      const id = await workout(friend, "notes", null);
      const { blockId } = await block(id, exercise);
      return {
        id, blockId,
        read: () => workouts.getNote(friend, id, blockId),
        save: (note: string) => workouts.updateNote(friend, id, blockId, { exerciseId, note }),
        finish: () => workouts.complete(friend, id),
      };
    }

    const first = await session();
    await first.save("draft");
    expect((await first.save(" ")).nextNote).toBeNull();
    expect(await first.save("  slow down  ")).toEqual({
      exerciseId, previousNote: null, nextNote: "slow down",
    });
    expect(JSON.stringify(await workouts.getSnapshot(first.id))).not.toContain("slow down");
    await first.finish();
    await expect(first.read()).rejects.toThrow();

    const unrelated = await session(lift);
    expect((await unrelated.read()).previousNote).toBeNull();
    await unrelated.finish();
    const abandoned = await session();
    expect((await abandoned.read()).previousNote).toBe("slow down");
    await workouts.discard(friend, abandoned.id);

    const second = await session();
    await pool.query("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2)", [second.id, viewer]);
    await pool.query("INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) VALUES ($1,$2,$3)",
      [second.blockId, viewer, exerciseId]);
    expect((await workouts.getNote(viewer, second.id, second.blockId)).previousNote).toBeNull();
    expect((await second.read()).previousNote).toBe("slow down");
    expect(await second.save("pause")).toMatchObject({ previousNote: "slow down", nextNote: "pause" });
    await workouts.complete(viewer, second.id);
    const third = await session();
    expect((await third.read()).previousNote).toBe("pause");
    await third.finish();
    const fourth = await session();
    expect((await fourth.read()).previousNote).toBeNull();
    await workouts.discard(friend, fourth.id);
  });
});
