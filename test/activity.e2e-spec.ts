import { NotificationsService } from "../src/notifications/notifications";
import { FriendsService } from "../src/friends/friends.service";
import { UsersService } from "../src/users/users.service";
import { execFileSync } from "child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { PlannedWorkoutsService } from "../src/planned-workouts/planned-workouts.service";
import { DashboardService } from "../src/dashboard/dashboard.service";
import { DatabaseService } from "../src/database/database.service";
import { BODY_PARTS } from "../src/exercises/body-part";
import { ExercisesService } from "../src/exercises/exercises.service";
import { ProfileService } from "../src/profile/profile.service";
import { WorkoutTemplatesService } from "../src/workout-templates/workout-templates.service";
import { WorkoutsService } from "../src/workouts/workouts.service";

// npm run test:postgres requires initdb and pg_ctl. Never use the application's database.
const postgres = process.env.TEST_POSTGRES === "1" ? describe : describe.skip;
postgres("Workout history and dashboard (PostgreSQL)", () => {
  let directory: string;
  let pool: Pool;
  let templates: WorkoutTemplatesService;
  let inbox: NotificationsService;
  let friends: FriendsService;
  let workouts: WorkoutsService;
  let exercises: ExercisesService;
  let plans: PlannedWorkoutsService;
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
    templates = new WorkoutTemplatesService(db);
    inbox = new NotificationsService(db);
    friends = new FriendsService(db, new UsersService(db));
    workouts = new WorkoutsService(db);
    exercises = new ExercisesService(db);
    plans = new PlannedWorkoutsService(db);
    dashboard = new DashboardService(db, exercises, plans);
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

  it("excludes pending invitations and future accepted plans from the feed and calendar", async () => {
    const input = { name: "Push", date: "2099-01-15", from: "18:00", to: "19:00", participants: [friend] };
    const plan = await plans.create(viewer, input);
    const latest = await plans.create(viewer, { ...input, date: "2099-01-20" });
    for (const userId of [friend, viewer]) {
      const feed = await dashboard.list(userId, { page: 1, limit: 20 });
      expect(feed.items.some(item => item.invitation)).toBe(false);
      expect(feed.items.find(item => item.teamCalendar).teamCalendar.plans).toBeUndefined();
      expect(feed.items.filter(item => !item.monthlySummary && !item.ranking).slice(0, 3).map(item => item.type)).toEqual([
        "weeklySummary", "teamCalendar", "radar",
      ]);
    }
    await plans.respond(friend, latest.id, false);
    expect(await plans.getById(friend, plan.id)).toMatchObject({ date: input.date, from: input.from, to: input.to, status: "PENDING" });
    expect((await dashboard.list(friend, { page: 1, limit: 1 })).items[0].invitation).toBeUndefined();
    await plans.cancel(viewer, latest.id);
    await expect(plans.respond(viewer, plan.id, false)).rejects.toMatchObject({ status: 404 });
    await expect(plans.cancel(friend, plan.id)).rejects.toMatchObject({ status: 404 });
    await plans.respond(friend, plan.id, true);
    await expect(plans.respond(friend, plan.id, false)).rejects.toMatchObject({ status: 404 });
    const feed = await dashboard.list(friend, { page: 1, limit: 20 });
    expect(feed.items.find(item => item.teamCalendar).teamCalendar.plans).toBeUndefined();
    expect(feed.items.some(item => item.invitation)).toBe(false);
    expect((await dashboard.list(friend, { page: 2, limit: 1 })).items[0].type).toBe(feed.items[1].type);
    await expect(plans.create(viewer, { ...input, from: "18:30" })).rejects.toMatchObject({ code: "PLAN_DAY_BUSY" });
    const next = await plans.create(viewer, { ...input, date: "2099-01-16", from: "18:30" });
    expect((await dashboard.list(friend, {})).items[0].invitation).toBeUndefined();
    await plans.respond(friend, next.id, false);
    expect((await dashboard.list(friend, {})).items[0].invitation).toBeUndefined();
    await plans.cancel(viewer, plan.id);
    expect((await dashboard.list(friend, {})).items[0].type).toBe("weeklySummary");
    expect(await plans.upcoming(friend)).toEqual([]);
    await plans.cancel(viewer, next.id);
  });

  it("returns current participant avatars in plans, invitations and the calendar", async () => {
    const { id } = await plans.create(viewer, {
      name: "Push", date: "2099-01-15", from: "18:00", to: "19:00", participants: [friend],
    });
    try {
      await pool.query("UPDATE users SET avatar_url = '/uploads/avatars/host.jpg' WHERE id = $1", [viewer]);
      const expected = [
        { id: viewer, avatarUrl: "/uploads/avatars/host.jpg" },
        { id: friend, avatarUrl: "/assets/default-avatar.png" },
      ];
      expect((await plans.upcoming(viewer))[0].participants).toMatchObject(expected);
      await plans.respond(friend, id, true);
      await pool.query("UPDATE planned_workouts SET starts_at=now(), ends_at=now()+interval '1 hour' WHERE id=$1", [id]);
      const { items } = await dashboard.list(friend, {});
      expect(items[0].invitation.participants).toMatchObject(expected);
      expect(items.find(item => item.teamCalendar).teamCalendar.plans[0].participants).toMatchObject(expected);
    } finally {
      await pool.query("UPDATE users SET avatar_url = NULL WHERE id = $1", [viewer]);
      await plans.cancel(viewer, id);
    }
  });

  it("respects template access, Warsaw time and expired invitations", async () => {
    const templateId = await insert("INSERT INTO workout_templates(user_id,name) VALUES ($1,'Private')", viewer);
    const input = { name: "Push", date: "2099-01-15", from: "18:00", to: "19:00", participants: [friend], templateId };
    await expect(plans.create(friend, { ...input, participants: [viewer] }))
      .rejects.toMatchObject({ code: "WORKOUT_TEMPLATE_NOT_FOUND" });
    await expect(plans.create(viewer, { ...input, date: "2099-03-29", from: "02:30" }))
      .rejects.toMatchObject({ code: "VALIDATION_ERROR" });
    const first = await plans.create(viewer, input);
    expect((await plans.upcoming(viewer))[0].templateId).toBe(templateId);
    expect((await plans.upcoming(friend))[0].templateName).toBeNull();
    await pool.query("UPDATE planned_workouts SET starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' WHERE id = $1", [first.id]);
    await expect(plans.respond(friend, first.id, true)).rejects.toMatchObject({ status: 404 });
    const second = await plans.create(viewer, input);
    expect((await plans.upcoming(friend)).map(plan => plan.id)).toEqual([second.id]);
    await plans.cancel(viewer, first.id);
    await plans.cancel(viewer, second.id);
    await pool.query("DELETE FROM workout_templates WHERE id = $1", [templateId]);
  });

  const schedule = { name: "Push", date: "2099-01-15", from: "18:00", to: "19:00" };

  it("edits a solo plan and removes pending and accepted participants", async () => {
    const { id, exercises } = await plans.create(viewer, schedule);
    expect(exercises).toEqual([]);
    try {
      await expect(plans.getById(friend, id)).rejects.toMatchObject({ status: 404 });
      await plans.invite(viewer, id, [friend]);
      await expect(plans.update(friend, id, { name: "Other" })).rejects.toMatchObject({ status: 404 });
      await expect(plans.invite(viewer, id, [friend])).rejects.toMatchObject({ code: "WORKOUT_PARTICIPANT_DUPLICATE" });
      await plans.removeMember(viewer, id, friend);
      await expect(plans.respond(friend, id, true)).rejects.toMatchObject({ status: 404 });
      await plans.invite(viewer, id, [friend]);
      await plans.respond(friend, id, true);
      const added = await plans.addExercise(viewer, id, { exerciseId: lift, setsCount: 4 });
      const itemId = added.exercises[0].id;
      await plans.updateExercise(viewer, id, itemId, { setsCount: 5 });
      expect((await plans.getById(friend, id)).exercises[0].setsCount).toBe(5);
      await plans.addExercise(viewer, id, { exerciseId: lift });
      const updated = await plans.removeExercise(viewer, id, itemId);
      expect(updated.exercises).toMatchObject([{ position: 1, setsCount: 3 }]);
      await plans.removeMember(viewer, id, friend);
      await expect(plans.getById(friend, id)).rejects.toMatchObject({ status: 404 });
      await expect(plans.update(viewer, id, { from: "20:00" })).rejects.toMatchObject({ code: "VALIDATION_ERROR" });
      const edited = await plans.update(viewer, id, { name: "Legs", description: "Test", to: "20:00", exercises: [] });
      expect(edited).toMatchObject({ name: "Legs", description: "Test", to: "20:00", exercises: [] });
    } finally {
      await plans.cancel(viewer, id);
    }
  });

  it("copies ordered exercises and counts without sets from history or a template", async () => {
    const repeated = await plans.create(viewer, { ...schedule, repeatWorkoutId: older });
    expect(repeated.exercises).toMatchObject([{ exerciseId: lift, setsCount: 3 }]);
    expect(repeated.exercises[0]).not.toHaveProperty("sets");
    await plans.cancel(viewer, repeated.id);
    const template = await templates.create(viewer, {
      name: "Source", exercises: [{ exerciseId: lift, setsCount: 4 }, { exerciseId: lift, setsCount: 2 }],
    });
    const copied = await plans.create(viewer, { ...schedule, templateId: template.id });
    await pool.query("DELETE FROM workout_templates WHERE id = $1", [template.id]);
    expect((await plans.getById(viewer, copied.id)).exercises).toMatchObject([
      { position: 1, setsCount: 4 }, { position: 2, setsCount: 2 },
    ]);
    await plans.cancel(viewer, copied.id);
  });

  afterAll(async () => {
    if (pool) {
      await pool.end();
      execFileSync("pg_ctl", ["-D", directory, "-m", "fast", "-w", "stop"]);
    }
    if (directory) rmSync(directory, { recursive: true, force: true });
  });

  it("counts only the viewer's recorded working sets by body part in the selected window", async () => {
    const readRadar = async (id: string, days = 30) => {
      const index = (await dashboard.list(id, {})).items.findIndex(item => item.type === "radar");
      const feed = await dashboard.list(id, { page: index + 1, limit: 1 });
      expect(feed.items[0].type).toBe("radar");
      expect(feed.items[0].radar.map(period => period.days)).toEqual([7, 30, 90]);
      return feed.items[0].radar.find(period => period.days === days);
    };
    const empty = await readRadar(viewer);
    expect(empty.setsByBodyPart).toEqual(BODY_PARTS.map(bodyPart => ({ bodyPart, setsCount: 0 })));
    const chest = await insert(
      "INSERT INTO exercises(name_pl,name_en,body_part) VALUES ('press','press','CHEST')",
    );
    const recent = await workout(friend, "radar", 1);
    const active = await workout(friend, "active", null);
    const removed = await workout(friend, "removed", 1);
    await workouts.remove(friend, removed);
    try {
      const first = await block(recent, chest);
      const second = await block(recent, chest, 2);
      const third = await block(recent, lift, 3);
      await pool.query("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2)", [recent, viewer]);
      const other = await insert(
        "INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) VALUES ($1,$2,$3)",
        first.blockId, viewer, chest,
      );
      const pending = await block(active, chest);
      const deleted = await block(removed, chest);
      await pool.query(`INSERT INTO workout_exercise_sets
        (workout_block_exercise_id, position, reps, is_warming)
        VALUES ($1,1,6,false),($1,2,8,true),($1,3,null,false),($2,1,9,false),($3,1,4,false),
          ($4,1,12,false),($5,1,3,false),($6,1,7,false)`,
        [first.assignment, second.assignment, third.assignment, other, pending.assignment, deleted.assignment]);
      const radar = await readRadar(friend, 7);
      expect(radar.periodEnd.getTime() - radar.periodStart.getTime()).toBe(7 * 86400000);
      expect(radar.setsByBodyPart.filter(row => row.setsCount)).toEqual([
        { bodyPart: "CHEST", setsCount: 2 },
        { bodyPart: "BACK", setsCount: 5 },
      ]);
      expect((await readRadar(viewer)).setsByBodyPart.filter(row => row.setsCount))
        .toEqual([{ bodyPart: "CHEST", setsCount: 1 }]);
      await pool.query("UPDATE workouts SET completed_at=now()-interval '10 days' WHERE id=$1", [recent]);
      expect((await readRadar(viewer, 7)).setsByBodyPart).toEqual(empty.setsByBodyPart);
      expect((await readRadar(viewer, 30)).setsByBodyPart.find(row => row.bodyPart === "CHEST").setsCount).toBe(1);
    } finally {
      await pool.query("DELETE FROM workouts WHERE id = ANY($1::uuid[])", [[recent, active, removed]]);
      await pool.query("DELETE FROM exercises WHERE id=$1", [chest]);
    }
  });

  it("shows exactly one complete previous month only on Warsaw day one, independent of weekly boundaries", async () => {
    const user = await account("monthlyViewer");
    const start = "2027-02-28T23:00:00Z"; // Monday, March 1
    const end = "2027-03-31T22:00:00Z"; // April 1 after the DST switch
    const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse(end) - 1);
    try {
      for (const date of ["2027-02-28T22:59:59Z", start, "2027-03-31T21:59:59Z", end]) {
        const id = await workout(user, "month", 0);
        await pool.query("UPDATE workouts SET completed_at=$2, started_at=$2::timestamptz - interval '30 minutes' WHERE id=$1", [id, date]);
        const b = await insert("INSERT INTO workout_blocks(workout_id,position) VALUES ($1,1)", id);
        const a = await insert("INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) VALUES ($1,$2,$3)", b, user, lift);
        await pool.query(`INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,is_warming,is_prefilled)
          VALUES ($1,1,6,false,false), ($1,2,6,true,false), ($1,3,8,false,true)`, [a]);
      }
      const monthly = async () => (await dashboard.list(user, {})).items.filter(item => item.monthlySummary);
      expect(await monthly()).toHaveLength(0);
      clock.mockReturnValue(Date.parse(end));
      const { items } = await dashboard.list(user, {});
      expect(items[1].type).toBe("monthlySummary");
      expect(items[1].monthlySummary).toMatchObject({
        periodStart: new Date(start), periodEnd: new Date(Date.parse(end) - 1),
        workoutCount: 2, durationMinutes: 60, setCount: 2, exerciseCount: 2,
        favoriteExercise: { id: lift }, favoriteExerciseSetCount: 2,
      });
      expect(items.find(item => item.weeklySummary?.periodStart.getTime() === Date.parse(start))
        .weeklySummary.workoutCount).toBe(1);
      expect((await dashboard.list(user, { page: 2, limit: 1 })).items).toEqual([items[1]]);
      clock.mockReturnValue(Date.parse("2027-04-01T21:59:59.999Z"));
      expect(await monthly()).toHaveLength(1);
      clock.mockReturnValue(Date.parse("2027-04-01T22:00:00Z"));
      expect(await monthly()).toHaveLength(0);
      clock.mockReturnValue(Date.parse("2026-12-31T23:00:00Z"));
      expect((await monthly())[0].monthlySummary).toMatchObject({
        periodStart: new Date("2026-11-30T23:00:00Z"), periodEnd: new Date("2026-12-31T22:59:59.999Z"),
        workoutCount: 0, setCount: 0, durationMinutes: 0,
      });
    } finally {
      clock.mockRestore();
      await pool.query("DELETE FROM workouts WHERE created_by=$1", [user]);
    }
  });

  it("places each Warsaw calendar week at its end, including the current partial week", async () => {
    const now = Date.parse("2026-12-16T12:00:00Z");
    const clock = jest.spyOn(Date, "now").mockReturnValue(now);
    const ids: string[] = [];
    try {
      const user = await insert(`INSERT INTO users(username,username_ci,email,email_ci,password_hash)
        VALUES ('weeks','weeks','weeks','weeks','x')`);
      for (const date of ["2026-12-13T22:59:59Z", "2026-12-13T23:00:00Z", "2026-12-15T10:00:00Z"]) {
        const id = await workout(user, "calendar", 0);
        ids.push(id);
        await pool.query("UPDATE workouts SET completed_at=$2, started_at=$2::timestamptz - interval '30 minutes 30 seconds' WHERE id=$1", [id, date]);
      }
      await insert("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2)", ids[0], friend);
      for (const id of ids) {
        const b = await insert("INSERT INTO workout_blocks(workout_id,position) VALUES ($1,1)", id);
        const a = await insert("INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) VALUES ($1,$2,$3)", b, user, lift);
        await pool.query(`INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,is_warming,is_prefilled)
          VALUES ($1,1,6,false,false), ($1,2,8,false,false), ($1,3,4,true,false),
                 ($1,4,8,false,true), ($1,5,NULL,false,false)`, [a]);
        if (id === ids[0]) {
          const other = await insert("INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) VALUES ($1,$2,$3)", b, friend, lift);
          await insert("INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps) VALUES ($1,1,6)", other);
        }
      }
      const { items } = await dashboard.list(user, {});
      const weeks = items.filter(item => item.weeklySummary).map(item => item.weeklySummary);
      expect(weeks[0]).toMatchObject({
        periodStart: new Date("2026-12-13T23:00:00Z"), periodEnd: new Date(now),
        workoutCount: 2, setCount: 4, exerciseCount: 2, durationMinutes: 61,
      });
      expect(weeks[0]).not.toHaveProperty("participants");
      expect(weeks[1]).toMatchObject({
        periodStart: new Date("2026-12-06T23:00:00Z"), periodEnd: new Date("2026-12-13T22:59:59.999Z"),
        workoutCount: 1, setCount: 2, exerciseCount: 1, durationMinutes: 30,
        favoriteExercise: { id: lift }, favoriteExerciseSetCount: 2,
      });
      expect(weeks[2]).toMatchObject({ workoutCount: 0, setCount: 0, exerciseCount: 0, durationMinutes: 0 });
      expect(items[2].type).toBe("radar");
      expect(weeks.every((week, i) => !i || week.periodEnd.getTime() + 1 === weeks[i-1].periodStart.getTime())).toBe(true);
    } finally {
      clock.mockRestore();
      await pool.query("DELETE FROM workouts WHERE id = ANY($1::uuid[])", [ids]);
    }
  });

  it("shows each attendee once per Warsaw day, including only self and accepted friends", async () => {
    const clock = jest.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-16T12:00:00Z"));
    const user = (name: string) => insert(
      `INSERT INTO users(username,username_ci,email,email_ci,password_hash)
       VALUES ($1::text,$1::text,$1::text,$1::text,'x')`, name,
    );
    try {
      const me = await user("calendar-owner");
      const buddy = await user("calendar-buddy");
      const pending = await user("calendar-pending");
      const read = async () => (await dashboard.list(me, { page: 2, limit: 1 })).items[0].teamCalendar;
      expect(await read()).toEqual({ today: "2026-12-16", days: [] });
      await pool.query("UPDATE users SET avatar_url='/uploads/avatars/buddy.jpg' WHERE id=$1", [buddy]);
      await insert("INSERT INTO friendships(sender_id,receiver_id,status) VALUES ($1,$2,'ACCEPTED')", buddy, me);
      await insert("INSERT INTO friendships(sender_id,receiver_id,status) VALUES ($1,$2,'PENDING')", me, pending);
      const record = async (owner: string, date: string) => {
        const id = await workout(owner, "crew", 1);
        await pool.query("UPDATE workouts SET completed_at=$2 WHERE id=$1", [id, date]);
        return id;
      };
      await record(me, "2026-11-30T22:59:59Z");
      await record(buddy, "2026-11-30T23:00:00Z");
      await record(buddy, "2026-12-01T10:00:00Z");
      await record(pending, "2026-12-02T10:00:00Z");
      const together = await record(me, "2026-12-10T12:00:00Z");
      await insert("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2)", together, buddy);
      await record(me, "2026-12-16T10:00:00Z");
      const removed = await record(me, "2026-12-04T10:00:00Z");
      await workouts.remove(me, removed);
      await workout(buddy, "in progress", null);
      expect((await read()).days).toMatchObject([
        { date: "2026-12-01", hasOwnWorkout: false, participants: [{ id: buddy, avatarUrl: "/uploads/avatars/buddy.jpg" }] },
        { date: "2026-12-10", hasOwnWorkout: true, participants: [{ id: me }, { id: buddy }] },
        { date: "2026-12-16", hasOwnWorkout: true, participants: [{ id: me }] },
      ]);
    } finally {
      clock.mockRestore();
    }
  });

  it("groups a completed session before pagination and includes only accepted friends", async () => {
    const makeUser = (name: string) => insert(`INSERT INTO users(username,username_ci,email,email_ci,password_hash)
      VALUES ($1::text,$1::text,$1::text,$1::text,'x')`, name);
    const me = await makeUser("groupViewer");
    const buddy = await makeUser("groupBuddy");
    const outsider = await makeUser("groupPending");
    await pool.query(`INSERT INTO friendships(sender_id,receiver_id,status)
      VALUES ($1,$2,'ACCEPTED'),($3,$1,'ACCEPTED'),($1,$4,'PENDING')`, [me, friend, buddy, outsider]);
    await pool.query("UPDATE users SET show_workout_names_to_friends=false WHERE id=$1", [buddy]);
    await pool.query("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2),($1,$3)", [newer, buddy, outsider]);
    try {
      const feed = await dashboard.list(me, { limit: 50 });
      const cards = feed.items.filter(i => i.type === "friendWorkoutCompleted" && i.workout.id === newer);
      expect(cards).toHaveLength(1);
      expect(cards[0].workout).toMatchObject({
        name: "se*****",
        startedAt: expect.anything(), exerciseCount: 1, setCount: 3,
        participants: [{ id: friend, exerciseCount: 1, setCount: 3 }, { id: buddy, exerciseCount: 0, setCount: 0 }],
      });
      const page = await dashboard.list(me, { page: feed.items.indexOf(cards[0]) + 1, limit: 1 });
      expect(page.items[0].workout).toEqual(cards[0].workout);
      expect(page.meta.totalCount).toBe(feed.meta.totalCount);
    } finally {
      await pool.query("DELETE FROM workout_participants WHERE workout_id=$1 AND user_id IN ($2,$3)", [newer, buddy, outsider]);
    }
  });

  it("spaces a friend's records by five global positions across pages", async () => {
    const ids: string[] = [];
    try {
      for (let n = 0; n < 8; n++) {
        const id = await workout(friend, "personal best", 0);
        ids.push(id);
        await pool.query("UPDATE workouts SET completed_at=now()-$2 * interval '1 minute' WHERE id=$1", [id, 10 - n]);
        const { assignment } = await block(id, lift);
        await insert(`INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,weight)
          VALUES ($1,1,5,$2)`, assignment, 60 + n);
      }
      const pages = await Promise.all([1,2,3,4,5].map(page => dashboard.list(viewer, { page, limit: 3 })));
      const cards = pages.flatMap(page => page.items);
      const slots = cards.flatMap((item, index) => item.set && item.friend.id === friend ? [index + 1] : []);
      expect(slots.length).toBeGreaterThanOrEqual(2);
      expect(slots.slice(0, 2)).toEqual([6, 11]);
      expect(slots.every((slot, i) => !i || slot - slots[i - 1] >= 5)).toBe(true);
      expect(cards.filter(item => item.ranking).map(item => item.rankingPosition)).toEqual([5,10,15]);
    } finally {
      await pool.query("DELETE FROM workouts WHERE id = ANY($1::uuid[])", [ids]);
    }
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
    ).toEqual(["secret2", "secret2", "secret1"]);
    expect(visible.items[0].type).toBe("weeklySummary");
    const calendarIndex = visible.items[1].monthlySummary ? 2 : 1;
    expect(visible.items[calendarIndex + 1].type).toBe("radar");
    expect(visible.items[calendarIndex].type).toBe("teamCalendar");
    expect(visible.items[4].type).toBe("exerciseRanking");
    expect(visible.items.find(i => i.workout).workout).toMatchObject({
      name: "secret2",
      exerciseCount: 1,
      durationSeconds: 3600,
    });
    await profile.updateProfile(friend, { showWorkoutNamesToFriends: false });
    const pages = await Promise.all(
      Array.from({ length: Math.ceil(visible.meta.totalCount / 2) }, (_, index) =>
        dashboard.list(viewer, { page: index + 1, limit: 2 })),
    );
    expect(pages.every(p => p.meta.totalCount === visible.meta.totalCount)).toBe(true);
    expect(pages.flatMap(p => p.items)[calendarIndex + 1].radar).toHaveLength(3);
    expect(pages.flatMap(p => p.items)[calendarIndex].teamCalendar).toBeDefined();
    expect(pages.flatMap(p => p.items).filter(i => i.type === "teamCalendar")).toHaveLength(1);
    expect(pages.flatMap(p => p.items).filter(i => i.type === "radar")).toHaveLength(1);
    const items = pages.flatMap((p) => p.items);
    expect(items.map((i) => [i.type, i.workout?.id])).toEqual(
      visible.items.map((i) => [i.type, i.workout?.id]),
    );
    expect(items.filter((i) => i.workout).map((i) => i.workout.name)).toEqual(
      Array(3).fill("se*****"),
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
        expect(records.map((item) => item.friend.avatarUrl)).toEqual([expected]);
        const entries = items.flatMap((item) => item.ranking ?? []);
        expect(entries.length).toBeGreaterThan(0);
        for (const entry of entries) expect(entry).toMatchObject({ userId: friend, avatarUrl: expected, workoutName: "se*****" });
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
      expect(pages.every(p => p.meta.totalCount === pages[0].meta.totalCount)).toBe(true);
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
        .filter((i) => !i.ranking && !i.radar && !i.teamCalendar && !i.monthlySummary)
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
    await workouts.discard(friend, id);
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

  it("shares a live, read-only template and revokes access for future workouts", async () => {
    const { id } = await templates.create(friend, {
      name: "Shared routine", exercises: [{ exerciseId: lift }],
    });
    const start = () => workouts.create(viewer, { name: "Training", templateId: id });
    expect((await templates.list(viewer, {})).items).toHaveLength(0);
    await expect(templates.getById(viewer, id)).rejects.toThrow();
    await expect(templates.setShare(friend, id, friend, true)).rejects.toThrow();
    await templates.setShare(friend, id, viewer, true);
    await templates.setShare(friend, id, viewer, true);
    expect(await templates.listShares(friend, id)).toContainEqual(
      expect.objectContaining({ id: viewer, shared: true }),
    );
    expect(await templates.list(viewer, { search: "routine" })).toMatchObject({
      items: [{ id, isShared: true, exercisesCount: 1 }], meta: { totalCount: 1 },
    });
    expect((await templates.list(friend, {})).items[0].isShared).toBe(false);
    await templates.update(friend, id, { name: "New name" });
    expect(await templates.getById(viewer, id)).toMatchObject({ isShared: true, name: "New name" });
    await expect(templates.update(viewer, id, { name: "Blocked" })).rejects.toThrow();
    await expect(templates.remove(viewer, id)).rejects.toThrow();
    await expect(templates.addExercise(viewer, id, lift)).rejects.toThrow();
    await expect(templates.setShare(viewer, id, friend, true)).rejects.toThrow();
    await expect(templates.listShares(viewer, id)).rejects.toThrow();
    const session = await start();
    expect(session.blocks[0].exercises[0].exercise.id).toBe(lift);
    await workouts.discard(viewer, session.id);
    await templates.setShare(friend, id, viewer, false);
    await expect(start()).rejects.toThrow();
    expect((await templates.list(viewer, {})).items).toHaveLength(0);

    const other = await insert(`INSERT INTO users(username,username_ci,email,email_ci,password_hash)
      VALUES ('other','other','other','other','x')`);
    const friendship = await insert(
      "INSERT INTO friendships(sender_id,receiver_id,status) VALUES ($1,$2,'PENDING')", friend, other,
    );
    await expect(templates.setShare(friend, id, other, true)).rejects.toThrow();
    await pool.query("UPDATE friendships SET status='ACCEPTED' WHERE id=$1", [friendship]);
    await templates.setShare(friend, id, other, true);
    expect((await templates.getById(other, id)).isShared).toBe(true);
    await pool.query("DELETE FROM friendships WHERE id=$1", [friendship]);
    await expect(templates.getById(other, id)).rejects.toThrow();
  });

  it("copies only the selected participant's ordered exercises into an independent template", async () => {
    const workoutId = await workout(friend, "Private name", null);
    const copy = (userId: string, participantId = friend) =>
      templates.fromWorkout(userId, { workoutId, participantId, name: "My copy" });
    await expect(copy(friend)).rejects.toMatchObject({ status: 400 });
    const second = await insert(
      "INSERT INTO exercises(name_pl,name_en,body_part) VALUES ('row','row','BACK')",
    );
    await block(workoutId, lift, 3);
    const { blockId } = await block(workoutId, lift, 1);
    await block(workoutId, second, 2);
    await workouts.updateNote(friend, workoutId, blockId, { exerciseId: lift, note: "secret" });
    await pool.query("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2)", [workoutId, viewer]);
    await pool.query("INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) VALUES ($1,$2,$3)",
      [blockId, viewer, second]);
    await expect(copy(viewer)).rejects.toMatchObject({ status: 404 });
    const own = await copy(viewer, viewer);
    expect(own.exercises.map(item => item.exercise.id)).toEqual([second]);
    await workouts.complete(friend, workoutId);
    const stranger = await insert(`INSERT INTO users(username,username_ci,email,email_ci,password_hash)
      VALUES ('guest','guest','guest','guest','x')`);
    await expect(copy(stranger)).rejects.toMatchObject({ status: 404 });
    await expect(copy(viewer, stranger)).rejects.toMatchObject({ status: 404 });
    const saved = await copy(viewer);
    expect(saved).toMatchObject({ name: "My copy", isShared: false, description: null });
    expect(saved.exercises.map(item => item.exercise.id)).toEqual([lift, second, lift]);
    expect(JSON.stringify(saved)).not.toContain("secret");
    await expect(templates.getById(friend, saved.id)).rejects.toThrow();
    await workouts.remove(friend, workoutId);
    await expect(copy(viewer)).rejects.toMatchObject({ status: 404 });
    expect((await templates.getById(viewer, saved.id)).exercises).toHaveLength(3);
    const solo = await templates.fromWorkout(viewer, {
      workoutId: newer, participantId: friend, name: "Solo",
    });
    expect(solo.exercises[0].exercise.id).toBe(lift);
  });

  it("repeats only the set structure and warm-ups, leaving results blank for everyone", async () => {
    const source = await workout(friend, "Hidden name", null);
    const cardio = await insert(
      "INSERT INTO exercises(name_pl,name_en,body_part,is_cardio) VALUES ('run','run','OTHER',true)",
    );
    const run = await block(source, cardio, 2);
    const press = await block(source, lift);
    await block(source, lift, 3);
    const original = await insert(
      "INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,weight) VALUES ($1,2,8,62.5)",
      press.assignment,
    );
    await pool.query(`INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,weight,is_warming)
      VALUES ($1,1,6,30,true), ($1,3,null,null,false)`, [press.assignment]);
    await pool.query(`INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,duration_seconds)
      VALUES ($1,1,90)`, [run.assignment]);
    await pool.query("UPDATE users SET show_workout_names_to_friends=false WHERE id=$1", [friend]);
    await expect(workouts.create(viewer, { repeatWorkoutId: source })).rejects.toMatchObject({ status: 404 });
    await workouts.complete(friend, source);
    await expect(workouts.create(viewer, { repeatWorkoutId: source, templateId: lift }))
      .rejects.toMatchObject({ status: 400 });
    const copy = await workouts.create(viewer, { repeatWorkoutId: source });
    expect(copy).toMatchObject({ name: "Hi*********", isRepeat: true, status: "ACTIVE", completedAt: null, createdBy: viewer });
    expect(copy.participants.map(p => p.id)).toEqual([viewer]);
    const assignments = copy.blocks.map(b => b.exercises[0]);
    expect(assignments.map(a => a.exercise.id)).toEqual([lift, cardio, lift]);
    expect(assignments[0].sets).toMatchObject([
      { position: 1, reps: null, weight: null, isWarming: true, isPrefilled: false },
      { position: 2, reps: null, weight: null, isWarming: false, isPrefilled: false, isPb: false },
      { position: 3, reps: null, weight: null, isPrefilled: false },
    ]);
    expect(assignments[1].sets[0]).toMatchObject({ durationSeconds: null, isPrefilled: false });
    expect(assignments[2].sets).toHaveLength(0);
    const setId = assignments[0].sets[1].id;
    expect(setId).not.toBe(original);
    const saved = await workouts.updateSet(viewer, copy.id, copy.blocks[0].id, setId, { reps: 9, weight: 40 });
    expect(saved).toMatchObject({ reps: 9, weight: 40, isPrefilled: false });
    await workouts.complete(viewer, copy.id);
    expect((await workouts.getById(viewer, copy.id)).blocks[1].exercises[0].sets[0].isPrefilled).toBe(false);
    const own = await workouts.create(viewer, { repeatWorkoutId: copy.id, name: "Again" });
    const reloaded = await workouts.getActive(viewer);
    expect(reloaded.isRepeat).toBe(true);
    expect(reloaded.blocks[0].exercises[0].sets[1]).toMatchObject({ reps: null, weight: null });
    expect(reloaded.blocks[0].exercises[0].previousSets).toContainEqual(
      expect.objectContaining({ reps: 9, weight: 40 }),
    );
    await workouts.discard(viewer, own.id);
    expect((await workouts.getById(friend, source)).blocks[0].exercises[0].sets[1].reps).toBe(8);
    const partner = await insert(`INSERT INTO users(username,username_ci,email,email_ci,password_hash)
      VALUES ('partner','partner','partner','partner','x')`);
    await expect(workouts.create(partner, { repeatWorkoutId: source })).rejects.toMatchObject({ status: 404 });
    await insert("INSERT INTO friendships(sender_id,receiver_id,status) VALUES ($1,$2,'ACCEPTED')", viewer, partner);
    const group = await workouts.create(viewer, {
      repeatWorkoutId: source, repeatParticipantId: friend, participants: [partner],
    });
    const partnerSets = group.blocks[0].exercises.find(a => a.user.id === partner).sets;
    expect(partnerSets).toHaveLength(3);
    expect(partnerSets[1]).toMatchObject({ weight: null, reps: null, isPrefilled: false });
    const ownSets = group.blocks[0].exercises.find(a => a.user.id === viewer).sets;
    expect(ownSets[1]).toMatchObject({ weight: null, reps: null });
    await workouts.updateSet(viewer, group.id, group.blocks[0].id, ownSets[1].id, { reps: 8, weight: 50 });
    await workouts.complete(viewer, group.id);
    const selected = await workouts.create(partner, { repeatWorkoutId: group.id, repeatParticipantId: viewer });
    expect(selected.blocks[0].exercises[0].sets[1]).toMatchObject({ weight: null, reps: null });
    await workouts.discard(partner, selected.id);
    await workouts.remove(friend, source);
    await expect(workouts.create(viewer, { repeatWorkoutId: source })).rejects.toMatchObject({ status: 404 });
  });

  it("keeps each block's set count when saving, sharing and starting a template", async () => {
    const source = await workout(friend, "Source", null);
    const first = await block(source, lift);
    const second = await block(source, lift, 2);
    await block(source, lift, 3);
    await pool.query(`INSERT INTO workout_exercise_sets
      (workout_block_exercise_id, position, reps, weight, is_warming)
      VALUES ($1,1,6,30,true), ($1,2,5,45,false), ($2,1,8,35,false)`,
      [first.assignment, second.assignment]);
    const blank = await workouts.addSet(friend, source, first.blockId, { isWarming: false });
    expect(blank).toMatchObject({ position: 3, reps: null, weight: null });
    await expect(workouts.addSet(friend, source, first.blockId, { isWarming: false, reps: 6 }))
      .rejects.toMatchObject({ status: 400 });
    const save = (userId: string) => templates.fromWorkout(userId, {
      workoutId: source, participantId: friend, name: "Counts",
    });
    const owned = await save(friend);
    expect(owned.exercises.map(e => e.setsCount)).toEqual([3, 1, 0]);
    await workouts.complete(friend, source);
    expect((await save(viewer)).exercises.map(e => e.setsCount)).toEqual([3, 1, 0]);
    await templates.setShare(friend, owned.id, viewer, true);
    const item = owned.exercises[1];
    await expect(templates.updateExercise(viewer, owned.id, item.id, undefined, 7)).rejects.toThrow();
    const updated = await templates.updateExercise(friend, owned.id, item.id, undefined, 4);
    expect(updated).toMatchObject({ setsCount: 4, exercise: { id: lift } });
    await templates.moveExercise(friend, owned.id, item.id, 1);
    const shared = await templates.getById(viewer, owned.id);
    expect(shared.exercises.map(e => e.setsCount)).toEqual([4, 3, 0]);
    const session = await workouts.create(viewer, {
      name: "From template", templateId: owned.id, participants: [friend],
    });
    expect(session.isRepeat).toBe(false);
    expect(session.blocks.map(b => b.exercises.map(e => e.sets.length))).toEqual([[4,4],[3,3],[0,0]]);
    expect(session.blocks[0].exercises[0].sets.map(s => s.position)).toEqual([1,2,3,4]);
    expect(session.blocks[1].exercises[0].sets[0]).toMatchObject({
      weight: null, reps: null, isWarming: false, isPrefilled: false,
    });
    await workouts.discard(viewer, session.id);
    const manual = await templates.create(viewer, {
      name: "Manual", exercises: [{ exerciseId: lift, setsCount: 5 }, { exerciseId: lift }],
    });
    expect(manual.exercises.map(e => e.setsCount)).toEqual([5,3]);
    const added = await templates.addExercises(viewer, manual.id, [{ exerciseId: lift, setsCount: 6 }]);
    expect(added[0].setsCount).toBe(6);
  });

  it("returns workout dates, duration, participant avatars and distinct personal exercises in both histories", async () => {
    const id = await workout(friend, "Shared training", 0);
    const press = await insert(
      "INSERT INTO exercises(name_pl,name_en,body_part) VALUES ('history press','history press','CHEST')",
    );
    const empty = await insert(
      "INSERT INTO exercises(name_pl,name_en,body_part) VALUES ('history empty','history empty','BACK')",
    );
    await pool.query("UPDATE users SET avatar_url='/uploads/avatars/viewer.jpg' WHERE id=$1", [viewer]);
    await insert("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2)", id, viewer);
    for (const [index, exerciseId] of [press, lift, press, empty].entries()) {
      const row = await block(id, exerciseId, index + 1);
      await insert("INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps) VALUES ($1,1,$2)",
        row.assignment, exerciseId === empty ? null : 8);
      if (exerciseId === empty) {
        const partner = await insert(
          "INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) VALUES ($1,$2,$3)",
          row.blockId, viewer, empty,
        );
        await insert("INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps) VALUES ($1,1,6)", partner);
      }
    }
    const result = await exercises.history(friend, press, { page: 1, limit: 1 });
    expect(result.meta.totalCount).toBe(1);
    const entry = result.items[0];
    expect(entry.sets).toHaveLength(2);
    expect(entry).toMatchObject({ workoutId: id, durationSeconds: 3600, exerciseCount: 2 });
    expect(new Date(entry.completedAt).getTime() - new Date(entry.startedAt).getTime()).toBe(3600000);
    expect(entry.participants).toHaveLength(2);
    expect(entry.participants).toEqual(expect.arrayContaining([
      { id: viewer, username: "viewer", avatarUrl: "/uploads/avatars/viewer.jpg" },
      { id: friend, username: "friend", avatarUrl: "/assets/default-avatar.png" },
    ]));
    const list = await workouts.list(friend, { limit: 100 });
    expect(list.items.find(item => item.id === id)).toMatchObject({
      exerciseCount: 2, setCount: 3, blocksCount: 4, participants: entry.participants, durationSeconds: 3600,
    });
    const mine = await workouts.list(viewer, { limit: 100 });
    expect(mine.items.find(item => item.id === id)).toMatchObject({ exerciseCount: 1, setCount: 1 });
    const profile = await friends.getFriendProfile(viewer, friend);
    expect(profile.recentWorkouts.find(item => item.id === id)).toMatchObject({
      exerciseCount: 2, setCount: 3, participants: entry.participants,
    });
    await pool.query("UPDATE workouts SET started_at=NULL WHERE id=$1", [id]);
    expect((await exercises.history(friend, press, {})).items[0].durationSeconds).toBeNull();
  });

  it("groups active friends and rechecks access on each read-only preview", async () => {
    const user = (name: string) => insert(
      "INSERT INTO users(username,username_ci,email,email_ci,password_hash) VALUES ($1::text,$1::text,$1::text,$1::text,'x')", name,
    );
    const me = await user("watcher");
    const buddy = await user("buddyLive");
    const pending = await user("pendingLive");
    await pool.query(`INSERT INTO friendships(sender_id,receiver_id,status)
      VALUES ($1,$2,'ACCEPTED'),($3,$1,'ACCEPTED'),($1,$4,'PENDING')`, [me, friend, buddy, pending]);
    const id = await workout(friend, "secret", null);
    await pool.query("UPDATE users SET show_workout_names_to_friends=false WHERE id=$1", [friend]);
    await pool.query("INSERT INTO workout_participants(workout_id,user_id) VALUES ($1,$2),($1,$3)", [id, buddy, pending]);
    const { assignment } = await block(id, lift);
    const feed = await dashboard.list(me, {});
    const cards = feed.items.filter(item => item.liveWorkout?.id === id);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({
      type: "friendWorkoutActive", liveWorkout: { name: "se****", exerciseCount: 0, setCount: 0, participants: [{ id: buddy }, { id: friend }] },
    });
    expect(cards[0].liveWorkout.participants[1]).not.toHaveProperty("exercises");
    expect(feed.items.filter(item => !item.monthlySummary && !item.ranking).slice(0, 4).map(item => item.type)).toEqual(["weeklySummary", "teamCalendar", "radar", "friendWorkoutActive"]);
    const initial = await dashboard.preview(me, id);
    await expect(workouts.getById(me, id)).rejects.toMatchObject({ status: 403 });
    expect((await workouts.getById(me, id, "preview")).name).toBe("se****");
    expect(initial.name).toBe("se****");
    expect(initial.participants[1].exercises[0].sets).toEqual([]);
    await pool.query(`INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps,weight,is_prefilled)
      VALUES ($1,1,6,42.5,false),($1,2,6,42.5,true)`, [assignment]);
    expect((await dashboard.preview(me, id)).participants).toMatchObject([
      { id: buddy, exercises: [] }, { id: friend, exercises: [{ sets: [{ reps: 6, weight: 42.5 }] }] },
    ]);
    const shared = await insert(
      "INSERT INTO workout_block_exercises(block_id,user_id,exercise_id) SELECT block_id,$2,exercise_id FROM workout_block_exercises WHERE id=$1",
      assignment, buddy,
    );
    await insert("INSERT INTO workout_exercise_sets(workout_block_exercise_id,position,reps) VALUES ($1,1,6)", shared);
    expect(await dashboard.preview(me, id)).toMatchObject({ exerciseCount: 1, setCount: 2 });
    await pool.query("DELETE FROM friendships WHERE sender_id=$1 AND receiver_id=$2", [me, friend]);
    expect(await dashboard.preview(me, id)).toMatchObject({ exerciseCount: 1, setCount: 1 });
    expect((await dashboard.preview(me, id)).participants).toMatchObject([{ id: buddy }]);
    await pool.query("DELETE FROM friendships WHERE sender_id=$1 AND receiver_id=$2", [buddy, me]);
    await expect(dashboard.preview(me, id)).rejects.toMatchObject({ status: 404 });
    await expect(workouts.getById(me, id, "preview")).rejects.toMatchObject({ status: 403 });
    await pool.query("UPDATE workouts SET status='COMPLETED', completed_at=now() WHERE id=$1", [id]);
    await expect(dashboard.preview(viewer, id)).rejects.toMatchObject({ status: 404 });
    const details = await workouts.getById(viewer, id, "preview");
    expect(details).toMatchObject({
      name: "se****", participants: [{ id: friend }],
      blocks: [{ exercises: [{ user: { id: friend }, previousSets: [], sets: [{ reps: 6 }] }] }],
    });
    expect(await workouts.getBlock(viewer, id, details.blocks[0].id)).toEqual(details.blocks[0]);
    expect((await workouts.getById(friend, id, "preview")).name).toBe("secret");
    await profile.updateProfile(friend, { showWorkoutNamesToFriends: true });
    expect((await workouts.getById(viewer, id, "preview")).name).toBe("secret");
    expect((await dashboard.list(viewer, {})).items.some(item => item.liveWorkout?.id === id)).toBe(false);
  });

  const account = (name: string) => insert(
    "INSERT INTO users(username,username_ci,email,email_ci,password_hash) VALUES ($1::text,$1::text,$1::text,$1::text,'x')", name,
  );

  it("keeps notifications private and marks only selected events read", async () => {
    const sender = await account("notifySender");
    const receiver = await account("notifyReceiver");
    const request = await friends.sendRequest(sender, receiver);
    const [item] = (await inbox.list(receiver, {})).items;
    expect(item).toMatchObject({ kind: "friendRequest", actorId: sender, readAt: null });
    await inbox.read(sender, [item.id]);
    expect(await inbox.unread(receiver)).toEqual({ unread: 1 });
    await friends.declineRequest(receiver, request.id);
    expect((await inbox.list(sender, {})).items[0].kind).toBe("friendDeclined");
    const second = await friends.sendRequest(sender, receiver);
    await friends.acceptRequest(receiver, second.id);
    expect(await inbox.read(receiver, [item.id])).toEqual({ unread: 1 });
    expect(await inbox.read(receiver, [item.id])).toEqual({ unread: 1 });
    expect((await inbox.list(sender, {})).items[0].kind).toBe("friendAccepted");
    const { id } = await plans.create(sender, { ...schedule, participants: [receiver] });
    expect((await inbox.list(receiver, {})).items[0]).toMatchObject({ kind: "planInvitation", planId: id });
    await plans.respond(receiver, id, true);
    expect((await inbox.list(sender, {})).items[0].kind).toBe("planAccepted");
    await plans.cancel(sender, id);
    expect((await inbox.list(receiver, {})).items[0]).toMatchObject({
      kind: "planCancelled", planId: null, planName: schedule.name,
    });
  });

  it("reserves one day across concurrent responses, invitations and date changes", async () => {
    const guest = await account("busyGuest");
    const hosts = await Promise.all(["hostOne", "hostTwo", "hostThree"].map(account));
    for (const host of hosts) await pool.query(
      "INSERT INTO friendships(sender_id,receiver_id,status) VALUES ($1,$2,'ACCEPTED')", [host, guest],
    );
    const invitations = await Promise.all(hosts.slice(0, 2).map(host =>
      plans.create(host, { ...schedule, participants: [guest] })));
    const later = await plans.create(hosts[2], { ...schedule, date: "2099-01-16", participants: [guest] });
    const results = await Promise.allSettled(invitations.map(plan => plans.respond(guest, plan.id, true)));
    expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
    const lost = results.findIndex(result => result.status === "rejected");
    const rejected = await plans.getById(hosts[lost], invitations[lost].id);
    expect(rejected.participants.find(p => p.id === guest).status).toBe("DECLINED");
    expect((await inbox.list(hosts[lost], {})).items[0].kind).toBe("planDeclined");
    expect(await plans.busyFriends(hosts[2], schedule.date)).toEqual([guest]);
    await expect(plans.invite(hosts[lost], rejected.id, [guest])).rejects.toMatchObject({ status: 409 });
    await expect(plans.create(hosts[2], { ...schedule, participants: [guest] })).rejects.toMatchObject({ status: 409 });
    await expect(plans.update(hosts[2], later.id, { date: schedule.date })).rejects.toMatchObject({ status: 409 });
    expect((await plans.getById(guest, later.id)).status).toBe("PENDING");
    const own = await plans.create(guest, { ...schedule, date: later.date });
    expect((await plans.getById(hosts[2], later.id)).participants[1].status).toBe("DECLINED");
    await plans.cancel(guest, own.id);
    const parallel = await Promise.allSettled([plans.create(guest, { ...schedule, date: later.date }),
      plans.create(guest, { ...schedule, date: later.date })]);
    expect(parallel.filter(result => result.status === "fulfilled")).toHaveLength(1);
  });

  it("pins and consumes only today's confirmed plan in the workout transaction", async () => {
    const owner = await account("todayOwner");
    const guest = await account("todayGuest");
    const pending = await account("todayPending");
    await pool.query(`INSERT INTO friendships(sender_id,receiver_id,status)
      VALUES ($1,$2,'ACCEPTED'), ($1,$3,'ACCEPTED')`, [owner, guest, pending]);
    const plan = await plans.create(owner, { ...schedule, participants: [guest, pending],
      exercises: [{ exerciseId: lift, setsCount: 4 }] });
    await plans.respond(guest, plan.id, true);
    await expect(workouts.create(owner, { plannedWorkoutId: plan.id })).rejects.toMatchObject({ status: 404 });
    await pool.query(`UPDATE planned_workouts SET starts_at=now(), ends_at=now()+interval '1 hour' WHERE id=$1`, [plan.id]);
    const other = await plans.create(guest, { ...schedule, date: "2099-02-01", participants: [owner] });
    const feed = await dashboard.list(owner, {});
    expect(feed.items[0].invitation).toMatchObject({ id: plan.id, isToday: true, status: "ACCEPTED" });
    expect(feed.items.filter(item => item.invitation)).toHaveLength(1);
    expect(feed.items.find(item => item.teamCalendar).teamCalendar.plans).toEqual([feed.items[0].invitation]);
    const pendingFeed = await dashboard.list(pending, {});
    expect(pendingFeed.items.some(item => item.invitation)).toBe(false);
    expect(pendingFeed.items.find(item => item.teamCalendar).teamCalendar.plans).toBeUndefined();
    await expect(workouts.create(pending, { plannedWorkoutId: plan.id })).rejects.toMatchObject({ status: 404 });
    await expect(workouts.create(owner, { plannedWorkoutId: plan.id, participants: [pending] }))
      .rejects.toMatchObject({ status: 409 });
    const active = await workouts.create(owner, { name: "Other" });
    await expect(workouts.create(guest, { plannedWorkoutId: plan.id })).rejects.toMatchObject({ code: "WORKOUT_ACTIVE_ALREADY_EXISTS" });
    expect(await plans.today(guest)).toHaveLength(1);
    await pool.query("DELETE FROM workouts WHERE id=$1", [active.id]);
    const started = await workouts.create(guest, { plannedWorkoutId: plan.id, participants: [owner] });
    expect(started.name).toBe(plan.name);
    expect(started.participants).toHaveLength(2);
    expect(started.blocks[0].exercises.map(e => e.sets.length)).toEqual([4,4]);
    expect(await plans.today(owner)).toEqual([]);
    expect(await plans.upcoming(pending)).toEqual([]);
    await expect(workouts.create(guest, { plannedWorkoutId: plan.id })).rejects.toMatchObject({ status: 404 });
    await pool.query("UPDATE planned_workouts SET starts_at=now()-interval '2 days', ends_at=now()-interval '1 day' WHERE id=$1", [other.id]);
    await plans.purgeExpired();
    expect((await pool.query("SELECT id FROM planned_workouts WHERE id=$1", [other.id])).rows).toEqual([]);
  });
});
