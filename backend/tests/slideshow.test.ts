import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { seedDemo } from "../prisma/demo.ts";
import { createApp } from "../src/app.ts";
import { databaseUrl, loadLocalEnv } from "../src/config.ts";
import { createDatabase } from "../src/db.ts";

loadLocalEnv();
const testUrl = new URL(databaseUrl.parse(process.env.TEST_DATABASE_URL));
if (testUrl.hostname !== "127.0.0.1" || testUrl.port !== "5433" || testUrl.pathname !== "/storykeeper_test") {
  throw new Error("Slideshow tests require the isolated local storykeeper_test database on port 5433.");
}

const database = createDatabase(testUrl.href);
const origin = "http://localhost:3000";
const familyA = randomUUID();
const familyB = randomUUID();
const families = { familyId: { in: [familyA, familyB] } };
const slideshow = "/api/slideshow";
const settings = `${slideshow}/settings`;
const defaults = { displayDuration: 5, autoplay: true, backgroundSongId: null };
let mediaRoot: string;
let app: ReturnType<typeof createApp>;
let admin: ReturnType<typeof request.agent>;
let outsider: ReturnType<typeof request.agent>;

beforeAll(async () => {
  mediaRoot = await realpath(await mkdtemp(join(tmpdir(), "storykeeper-t05-")));
  app = createApp(database, { APP_ORIGIN: origin, MEDIA_ROOT: mediaRoot,
    PAIRING_SECRET: randomBytes(32).toString("base64url") });
  const password = randomBytes(24).toString("base64url");
  const login = async (id: string) => {
    const email = `${id}@storykeeper.example`;
    await seedDemo(database, id, email, password);
    const agent = request.agent(app);
    await agent.post("/api/auth/login").set("Origin", origin).send({ email, password }).expect(200);
    return agent;
  };
  admin = await login(familyA);
  outsider = await login(familyB);
});

beforeEach(async () => {
  await database.slideshowSettings.deleteMany({ where: families });
});

afterAll(async () => {
  try {
    await database.$transaction([
      database.photo.deleteMany({ where: families }),
      database.slideshowSettings.deleteMany({ where: families }),
      database.song.deleteMany({ where: families }),
      database.linkCode.deleteMany({ where: families }),
      database.device.deleteMany({ where: families }),
      database.admin.deleteMany({ where: families }),
      database.category.deleteMany({ where: families }),
      database.family.deleteMany({ where: { id: { in: [familyA, familyB] } } }),
    ]);
  } finally {
    await database.$disconnect();
    if (mediaRoot) await rm(mediaRoot, { recursive: true, force: true });
  }
});

function patch(fields: object, client = admin) {
  return client.patch(settings).set("Origin", origin).send(fields);
}

it("returns defaults and an empty collection without creating a row", async () => {
  await admin.get(settings).expect(200, { data: defaults }).expect("Cache-Control", "private, no-store");
  await admin.get(slideshow).expect(200, { data: { settings: defaults, photos: [] } });
  expect(await database.slideshowSettings.count({ where: families })).toBe(0);
});

it("persists partial updates and accepts both duration boundaries", async () => {
  const first = { ...defaults, displayDuration: 1 };
  await patch({ displayDuration: 1 }).expect(200, { data: first });
  const second = { ...first, autoplay: false };
  await patch({ autoplay: false }).expect(200, { data: second });
  const third = { ...second, displayDuration: 60 };
  await patch({ displayDuration: 60 }).expect(200, { data: third });
  const fourth = { ...third, autoplay: true };
  await patch({ autoplay: true }).expect(200, { data: fourth });
  await admin.get(settings).expect(200, { data: fourth });
  await admin.get(slideshow).expect(200, { data: { settings: fourth, photos: [] } });
  expect(await database.slideshowSettings.findUnique({ where: { familyId: familyA } }))
    .toEqual({ familyId: familyA, ...fourth });
  await outsider.get(settings).expect(200, { data: defaults });
  await patch({ displayDuration: 22 }, outsider).expect(200, { data: { ...defaults, displayDuration: 22 } });
  await admin.get(settings).expect(200, { data: fourth });
});

it("preserves both partial updates when the initial writes run concurrently", async () => {
  await Promise.all([patch({ displayDuration: 11 }).expect(200), patch({ autoplay: false }).expect(200)]);
  await admin.get(settings).expect(200, { data: { ...defaults, displayDuration: 11, autoplay: false } });
});

it("rejects empty, unknown, malformed and incorrectly typed settings", async () => {
  for (const fields of [{}, [], { familyId: familyB }, { displayDuration: 0 }, { displayDuration: 61 },
    { displayDuration: 1.5 }, { displayDuration: "5" }, { displayDuration: null }, { autoplay: "false" },
    { autoplay: null }, { backgroundSongId: "not-a-uuid" }, { backgroundSongId: 12 }]) {
    await patch(fields).expect(400);
  }
  await admin.patch(settings).set("Origin", origin).expect(400);
  await admin.patch(settings).set("Origin", origin).type("json").send("{").expect(400);
  expect(await database.slideshowSettings.count({ where: families })).toBe(0);
});

it("assigns and clears family music, including on deletion, and rejects foreign or missing songs", async () => {
  const addSong = (familyId: string) => database.song.create({
    data: { familyId, title: "Fictional melody", audioKey: `${randomUUID()}.mp3` },
  });
  const local = await addSong(familyA);
  const foreign = await addSong(familyB);
  const configured = { displayDuration: 13, autoplay: false, backgroundSongId: local.id };
  await patch(configured).expect(200, { data: configured });
  await patch({ backgroundSongId: foreign.id }, outsider).expect(200);
  await patch({ backgroundSongId: foreign.id, displayDuration: 40 }).expect(404);
  await patch({ backgroundSongId: randomUUID() }).expect(404);
  await admin.get(settings).expect(200, { data: configured });
  const cleared = { ...configured, backgroundSongId: null };
  await patch({ backgroundSongId: null }).expect(200, { data: cleared });
  await admin.get(settings).expect(200, { data: cleared });
  await patch({ backgroundSongId: local.id }).expect(200, { data: configured });
  await admin.delete(`/api/music/${local.id}`).set("Origin", origin).expect(204);
  await admin.get(settings).expect(200, { data: cleared });
  await outsider.get(settings).expect(200, { data: { ...defaults, backgroundSongId: foreign.id } });
});

it("serializes concurrent song assignment and deletion without leaving a stale reference", async () => {
  const song = await database.song.create({
    data: { familyId: familyA, title: "Fictional concurrent melody", audioKey: `${randomUUID()}.mp3` },
  });
  const locked = Promise.withResolvers<number>();
  const release = Promise.withResolvers<void>();
  const locking = database.$transaction(async (transaction) => {
    const [row] = await transaction.$queryRaw<{ pid: number }[]>`
      SELECT pg_backend_pid() AS pid FROM songs WHERE id = ${song.id}::uuid FOR UPDATE
    `;
    locked.resolve(row.pid);
    await release.promise;
  });
  const pid = await Promise.race([locked.promise, locking.then(() => { throw new Error("Fixture lock ended early."); })]);
  const assignment = patch({ backgroundSongId: song.id }).then((response) => response);
  const deletion = admin.delete(`/api/music/${song.id}`).set("Origin", origin).then((response) => response);
  try {
    await vi.waitFor(async () => {
      const [row] = await database.$queryRaw<{ count: number }[]>`
        WITH RECURSIVE blocked(pid) AS (
          SELECT ${pid}::integer
          UNION
          SELECT activity.pid FROM pg_stat_activity AS activity
          JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
          WHERE activity.datname = current_database() AND activity.wait_event_type = 'Lock'
        )
        SELECT (count(*) - 1)::integer AS count FROM blocked
      `;
      expect(row.count).toBe(2);
    }, { timeout: 2500 });
  } finally {
    release.resolve();
    await Promise.all([locking, assignment, deletion]);
  }
  expect([200, 404]).toContain((await assignment).status);
  expect((await deletion).status).toBe(204);
  await admin.get(settings).expect(200, { data: defaults });
});

it("uses the photo list DTO and orders by date, creation time and UUID within the family", async () => {
  const byId = Array.from({ length: 5 }, () => randomUUID()).sort();
  const entries = [
    { id: byId[3]!, title: "Undated", memoryDate: null, createdAt: new Date("2024-01-01") },
    { id: byId[2]!, title: "Earlier creation", memoryDate: new Date("1970-06-15"), createdAt: new Date("2024-01-02") },
    { id: byId[1]!, title: "Higher UUID", memoryDate: new Date("1970-06-15"), createdAt: new Date("2024-01-03") },
    { id: byId[0]!, title: "Lower UUID", memoryDate: new Date("1970-06-15"), createdAt: new Date("2024-01-03") },
    { id: byId[4]!, title: "Earliest memory", memoryDate: new Date("1965-09-10"), createdAt: new Date("2024-01-04") },
  ];
  const addPhoto = (entry: typeof entries[number], familyId: string) => database.photo.create({
    data: { ...entry, familyId, imageKey: `${entry.id}-image.webp`, thumbnailKey: `${entry.id}-thumb.webp` },
  });
  for (const entry of entries) await addPhoto(entry, familyA);
  const foreign = await addPhoto({ ...entries[0]!, id: randomUUID(), title: "Other family" }, familyB);
  const list = await admin.get("/api/photos").expect(200);
  const result = await admin.get(slideshow).expect(200, { data: { settings: defaults, photos: list.body.data } });
  expect(result.body.data.photos.map((photo: { id: string }) => photo.id))
    .toEqual([byId[4], byId[2], byId[0], byId[1], byId[3]]);
  const other = await outsider.get(slideshow).expect(200);
  expect(other.body.data.photos.map((photo: { id: string }) => photo.id)).toEqual([foreign.id]);
});

it("permits tablet reads, requires an admin to write, and enforces Origin", async () => {
  const tablet = request.agent(app);
  const { body } = await admin.post("/api/auth/link-codes").set("Origin", origin).expect(201);
  await tablet.post("/api/auth/pair").set("Origin", origin).send({ code: body.data.code, name: "Fictional Tablet" })
    .expect(201);
  for (const path of [slideshow, settings]) {
    const result = await admin.get(path).expect(200);
    await tablet.get(path).expect(200, result.body);
    await request(app).get(path).expect(401);
  }
  await patch({ autoplay: false }, tablet).expect(403);
  await request(app).patch(settings).set("Origin", origin).send({ autoplay: false }).expect(401);
  await admin.patch(settings).send({ autoplay: false }).expect(403);
  for (const rejected of ["https://other.example", "null"]) {
    await admin.patch(settings).set("Origin", rejected).send({ autoplay: false }).expect(403);
  }
  await admin.get(settings).expect(200, { data: defaults });
});
