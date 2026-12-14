import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, realpath, rm, symlink, unlink, writeFile, link } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { crc32 } from "node:zlib";
import sharp from "sharp";
import request from "supertest";
import type { Response } from "supertest";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { seedDemo } from "../prisma/demo.ts";
import { createApp } from "../src/app.ts";
import { databaseUrl, loadLocalEnv } from "../src/config.ts";
import { createDatabase } from "../src/db.ts";
import { maxImageBytes, withImageJob } from "../src/storage/images.ts";
import { LocalStorage } from "../src/storage/local.ts";
import { createPhoto } from "../src/modules/photos/service.ts";

loadLocalEnv();
const testUrl = new URL(databaseUrl.parse(process.env.TEST_DATABASE_URL));
if (testUrl.hostname !== "127.0.0.1" || testUrl.port !== "5433" || testUrl.pathname !== "/storykeeper_test") {
  throw new Error("Photos tests require the isolated local storykeeper_test database on port 5433.");
}

const database = createDatabase(testUrl.href);
const origin = "http://localhost:3000";
const familyA = randomUUID();
const familyB = randomUUID();
const familyIds = [familyA, familyB];
const emailA = `${familyA}@storykeeper.example`;
const emailB = `${familyB}@storykeeper.example`;
const password = randomBytes(24).toString("base64url");
const photos = "/api/photos";
const categories = "/api/categories";
let temp: string;
let storage: LocalStorage;
let app: ReturnType<typeof createApp>;
let admin: ReturnType<typeof request.agent>;
let outsider: ReturnType<typeof request.agent>;
let png: Buffer;

const config = () => ({
  APP_ORIGIN: origin, MEDIA_ROOT: storage.root, PAIRING_SECRET: randomBytes(32).toString("base64url"),
});
const source = (width = 32, height = 16) => sharp({
  create: { width, height, channels: 3, background: "red" },
});

beforeAll(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "storykeeper-photo-test-")));
  storage = new LocalStorage(join(temp, "media"));
  await storage.initialize();
  app = createApp(database, config(), storage);
  png = await source().png().toBuffer();
  await seedDemo(database, familyA, emailA, password);
  await seedDemo(database, familyB, emailB, password);
  admin = request.agent(app);
  outsider = request.agent(app);
  await admin.post("/api/auth/login").set("Origin", origin).send({ email: emailA, password }).expect(200);
  await outsider.post("/api/auth/login").set("Origin", origin).send({ email: emailB, password }).expect(200);
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  try {
    await database.$transaction([
      database.photo.deleteMany({ where: { familyId: { in: familyIds } } }),
      database.linkCode.deleteMany({ where: { familyId: { in: familyIds } } }),
      database.device.deleteMany({ where: { familyId: { in: familyIds } } }),
      database.admin.deleteMany({ where: { familyId: { in: familyIds } } }),
      database.category.deleteMany({ where: { familyId: { in: familyIds } } }),
      database.slideshowSettings.deleteMany({ where: { familyId: { in: familyIds } } }),
      database.family.deleteMany({ where: { id: { in: familyIds } } }),
    ]);
  } finally {
    await database.$disconnect();
    if (temp) await rm(temp, { recursive: true, force: true });
  }
});

function upload(image = png, filename = "Fictional memory.png", client = admin) {
  return client.post(photos).set("Origin", origin)
    .attach("image", image, { filename, contentType: "application/octet-stream" });
}

function photoBody({ body }: Response) {
  return body.data as {
    id: string; title: string; description: string | null; memoryDate: string | null; categoryId: string | null;
    category: { id: string; name: string } | null; imageUrl: string; thumbnailUrl: string;
  };
}

async function category(name: string, client = admin) {
  const { body } = await client.post(categories).set("Origin", origin).send({ name }).expect(201);
  return body.data.id as string;
}

it.each(["jpeg", "png", "webp", "gif", "tiff", "avif"] as const)("accepts actual %s and stores only two WebPs", async (format) => {
  const before = await readdir(storage.root);
  const fixture = await source()[format]().toBuffer();
  const response = await upload(fixture, "Fictional picture.unrelated").expect(201);
  const photo = photoBody(response);
  expect(Object.keys(photo).sort()).toEqual([
    "category", "categoryId", "createdAt", "description", "id", "imageUrl", "memoryDate", "thumbnailUrl", "title", "updatedAt",
  ]);
  expect(photo.title).toBe("Fictional picture");
  for (const url of [photo.imageUrl, photo.thumbnailUrl]) {
    const result = await admin.get(url).expect("Content-Type", "image/webp")
      .expect("Cache-Control", "private, no-store").expect("X-Content-Type-Options", "nosniff").expect(200);
    expect(await sharp(result.body).metadata()).toMatchObject({ format: "webp", width: 32, height: 16 });
  }
  const added = (await readdir(storage.root)).filter((entry) => !before.includes(entry));
  expect(added).toHaveLength(2);
  expect(added.every((entry) => entry.endsWith(".webp"))).toBe(true);
});

it("orients the image before resizing, preserves aspect ratio, and strips private metadata", async () => {
  const jpeg = await source(2600, 1300).withMetadata({ orientation: 6 }).withExifMerge({
    IFD0: { Copyright: "Fictional metadata" },
  }).jpeg().toBuffer();
  expect(await sharp(jpeg).metadata()).toMatchObject({ orientation: 6, exif: expect.any(Buffer), icc: expect.any(Buffer) });
  const photo = photoBody(await upload(jpeg).expect(201));
  for (const [url, width, height] of [[photo.imageUrl, 1024, 2048], [photo.thumbnailUrl, 200, 400]] as const) {
    const { body } = await admin.get(url).expect(200);
    const metadata = await sharp(body).metadata();
    expect(metadata).toMatchObject({ width, height, format: "webp" });
    for (const field of ["exif", "icc", "iptc", "xmp", "orientation"] as const) {
      expect(metadata[field]).toBeUndefined();
    }
    if (url === photo.thumbnailUrl) expect(body.length).toBeLessThanOrEqual(200_000);
  }
});

it.each(["gif", "tiff"] as const)("uses only the first %s frame or page", async (format) => {
  const width = 8;
  const height = 6;
  const pixels = Buffer.alloc(width * height * 2 * 3);
  for (let offset = 0; offset < pixels.length; offset += 3) {
    pixels[offset + (offset < pixels.length / 2 ? 0 : 2)] = 255;
  }
  const input = sharp(pixels, { raw: { width, height: height * 2, channels: 3, pageHeight: height } });
  const fixture = await input[format]().toBuffer();
  expect((await sharp(fixture).metadata()).pages).toBe(2);
  const photo = photoBody(await upload(fixture).expect(201));
  for (const url of [photo.imageUrl, photo.thumbnailUrl]) {
    const { body } = await admin.get(url).expect(200);
    const output = await sharp(body).raw().toBuffer({ resolveWithObject: true });
    expect(output.info).toMatchObject({ width, height });
    expect(output.data[0]).toBeGreaterThan(230);
    expect(output.data[2]).toBeLessThan(30);
  }
});

it("rejects fake, unsupported, corrupt, excessive-byte and excessive-pixel inputs", async () => {
  const before = await readdir(storage.root);
  const beforeCount = await database.photo.count({ where: { familyId: familyA } });
  const bmp = Buffer.alloc(60);
  bmp.write("BM");
  const brandedHeic = Buffer.from("000000186674797068656963000000006d69663168656963", "hex");
  for (const bytes of [Buffer.from("fake photo"), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), bmp, brandedHeic]) {
    await upload(bytes).expect(415);
  }
  const corrupt = png.subarray(0, 40);
  await upload(corrupt).expect(422);
  const excessivePixels = Buffer.from(png);
  excessivePixels.writeUInt32BE(10_000, 16);
  excessivePixels.writeUInt32BE(5_001, 20);
  excessivePixels.writeUInt32BE(crc32(excessivePixels.subarray(12, 29)), 29);
  await upload(excessivePixels).expect(422);
  await upload(Buffer.alloc(maxImageBytes + 1)).expect(413);
  expect(await readdir(storage.root)).toEqual(before);
  expect(await database.photo.count({ where: { familyId: familyA } })).toBe(beforeCount);
});

it("bounds chunked multipart requests and cleans an interrupted upload", async () => {
  const login = await request(app).post("/api/auth/login").set("Origin", origin)
    .send({ email: emailA, password }).expect(200);
  const cookie = (login.headers["set-cookie"] as unknown as string[])[0].split(";")[0];
  const server = app.listen(0, "127.0.0.1");
  const listening = once(server, "listening");
  const initialEntries = await readdir(storage.root);
  try {
    await listening;
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture server did not start.");
    const startUpload = () => httpRequest({
      host: "127.0.0.1", port: address.port, path: photos, method: "POST",
      headers: { Origin: origin, Cookie: cookie, "Content-Type": "multipart/form-data; boundary=fixture" },
    });
    const part = '--fixture\r\nContent-Disposition: form-data; name="image"; filename="fiction.png"\r\n\r\n';
    const closing = "\r\n--fixture--\r\n";

    const chunked = startUpload();
    chunked.setTimeout(3000, () => chunked.destroy(new Error("Fixture upload response timed out.")));
    const received = once(chunked, "response");
    chunked.write(part);
    // Exactly 25 MiB in the file, with an excessive multipart epilogue.
    const atLimit = Buffer.alloc(maxImageBytes);
    png.copy(atLimit);
    chunked.write(atLimit);
    chunked.write(closing);
    chunked.end(Buffer.alloc(129 * 1024));
    const [result] = await received;
    const finished = once(result, "end");
    result.resume();
    expect(result.statusCode).toBe(413);
    await finished;

    const broken = startUpload();
    broken.on("error", () => {});
    broken.write(part);
    broken.write(png);
    await vi.waitFor(async () => {
      expect((await readdir(storage.root)).some((entry) => entry.startsWith(".upload-"))).toBe(true);
    });
    broken.destroy();
    await vi.waitFor(async () => expect(await readdir(storage.root)).toEqual(initialEntries));
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});

it("rejects malformed, duplicate, foreign-tenant and multiple-file form fields", async () => {
  await admin.post(photos).set("Origin", origin).set("Content-Type", "multipart/form-data").send("bad").expect(400);
  await admin.post(photos).set("Origin", origin).field("title", "No image").expect(400);
  await upload().attach("image", png, "second.png").expect(400);
  await upload().field("title", "First").field("title", "Second").expect(400);
  await upload().field("title[0]", "Nested").expect(400);
  await upload().field("title", "  ").expect(400);
  await upload().field("familyId", familyB).expect(400);
  await upload().field("memoryDate", "2025-02-29").expect(400);
  await upload().field("description", "x".repeat(2001)).expect(400);
});

it("allows only two staged image jobs and isolates failures across independent posts", async () => {
  const originalPut = storage.put.bind(storage);
  const release = Promise.withResolvers<void>();
  const initial = await readdir(storage.root);
  const put = vi.spyOn(storage, "put").mockImplementation(async (key, bytes) => {
    await release.promise;
    return originalPut(key, bytes);
  });
  const uploads = Promise.all([
    upload().field("title", "Independent A"), upload().field("title", "Independent B"), upload(Buffer.from("invalid")),
  ]);
  try {
    await vi.waitFor(() => expect(put).toHaveBeenCalledTimes(2));
    await delay(50);
    expect((await readdir(storage.root)).filter((entry) => entry.startsWith(".upload-"))).toHaveLength(2);
  } finally {
    release.resolve();
    await uploads;
  }
  expect((await uploads).map(({ status }) => status)).toEqual([201, 201, 415]);
  expect((await readdir(storage.root)).filter((entry) => !initial.includes(entry))).toHaveLength(4);
});

it("rejects a full upload queue before staging, removes canceled waiters, and releases timed-out waiters", async () => {
  const release = Promise.withResolvers<void>();
  const signal = new AbortController().signal;
  const active = Promise.all([withImageJob(signal, () => release.promise), withImageJob(signal, () => release.promise)]);
  const canceled = new AbortController();
  const queuedWork = vi.fn(async () => {});
  const busy = { status: 503, code: "UPLOAD_BUSY" };
  const initial = await readdir(storage.root);
  const queued: Promise<unknown>[] = [];
  try {
    const canceledJob = withImageJob(canceled.signal, queuedWork).catch((error: unknown) => error);
    canceled.abort();
    expect(await canceledJob).toBe(canceled.signal.reason);

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    for (let index = 0; index < 4; index++) {
      queued.push(withImageJob(signal, queuedWork).catch((error: unknown) => error));
    }
    await upload().expect("Connection", "close").expect(503, {
      error: { code: "UPLOAD_BUSY", message: "The upload service is busy. Try again shortly." },
    });
    expect(await readdir(storage.root)).toEqual(initial);
    await vi.advanceTimersByTimeAsync(15_000);
    for (const result of await Promise.all(queued)) expect(result).toMatchObject(busy);
    expect(queuedWork).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    release.resolve();
    await Promise.all([active, ...queued]);
  }
  await upload().expect(201);
});

it("creates, reads, sorts, renames and deletes categories with normalized per-family uniqueness", async () => {
  const cached = await admin.get(categories).expect(200);
  const etag: string = cached.headers.etag;
  expect(etag).toBeTruthy();
  await admin.get(categories).set("If-None-Match", etag).expect(304).expect("");
  await request(app).get(categories).set("If-None-Match", etag).expect(401);
  const zebra = await category("Zebra");
  const alpha = await category("  Alpha  ");
  await category("alpha", outsider);
  await admin.get(`${categories}/${alpha}`).expect(200, { data: { id: alpha, name: "Alpha" } });
  const { body } = await admin.get(categories).expect(200);
  const ids = (body.data as { id: string }[]).map(({ id }) => id);
  expect(ids.indexOf(alpha)).toBeLessThan(ids.indexOf(zebra));
  await admin.post(categories).set("Origin", origin).send({ name: "ＡＬＰＨＡ" }).expect(409);
  await admin.post(categories).set("Origin", origin).send({ name: "㍿".repeat(41) }).expect(400);
  await admin.patch(`${categories}/${zebra}`).set("Origin", origin).send({ name: "alpha" }).expect(409);
  await admin.patch(`${categories}/${zebra}`).set("Origin", origin).send({ name: "  Bunny " })
    .expect(200, { data: { id: zebra, name: "Bunny" } });
  await admin.patch(`${categories}/${zebra}`).set("Origin", origin).send({ name: null }).expect(400);
  await admin.delete(`${categories}/${zebra}`).set("Origin", origin).expect(204);
  await admin.get(`${categories}/${zebra}`).expect(404);
});

it("filters and orders photos with nulls last and stable creation time and ID tie breakers", async () => {
  const categoryId = await category("Ordering fixture");
  const fixtures = [
    { title: "Unknown", date: null, created: "2025-01-02" },
    { title: "After", date: "2025-01-02", created: "2025-01-01" },
    { title: "First tie", date: "2024-02-29", created: "2025-01-01" },
    { title: "Second tie", date: "2024-02-29", created: "2025-01-01" },
    { title: "Same date later", date: "2024-02-29", created: "2025-01-02" },
  ];
  const ids: string[] = [];
  for (const { title, date, created } of fixtures) {
    const form = upload().field("title", title).field("categoryId", categoryId);
    if (date) form.field("memoryDate", date);
    const photo = photoBody(await form.expect(201));
    expect(photo.memoryDate).toBe(date);
    ids.push(photo.id);
    await database.photo.update({ where: { id: photo.id, familyId: familyA }, data: { createdAt: new Date(created) } });
  }
  const { body } = await admin.get(photos).query({ categoryId }).expect(200);
  expect((body.data as { id: string }[]).map(({ id }) => id)).toEqual([
    ...[ids[2], ids[3]].sort(), ids[4], ids[1], ids[0],
  ]);
  await admin.get(photos).query({ categoryId: randomUUID() }).expect(404);
  await admin.get(photos).query({ categoryId: [categoryId, categoryId] }).expect(400);
  await admin.get(photos).query({ familyId: familyA }).expect(400);
});

it("patches photo metadata, detaches a deleted category and removes both files when deleting the photo", async () => {
  const first = await category("Patch fixture");
  const second = await category("Delete fixture");
  const photo = photoBody(await upload().field("categoryId", first).field("description", "Fictional description")
    .field("memoryDate", "2020-01-15").expect(201));
  const path = `${photos}/${photo.id}`;
  const before = await database.photo.findUniqueOrThrow({ where: { id: photo.id, familyId: familyA } });
  const patched = photoBody(await admin.patch(path).set("Origin", origin)
    .send({ title: "New title", description: null, memoryDate: null, categoryId: null }).expect(200));
  expect(patched).toMatchObject({ title: "New title", category: null, categoryId: null, memoryDate: null, description: null });
  await admin.patch(path).set("Origin", origin).send({ categoryId: second }).expect(200);
  await admin.patch(path).set("Origin", origin).send({}).expect(400);
  await admin.patch(path).set("Origin", origin).send({ familyId: familyB }).expect(400);
  await admin.delete(`${categories}/${second}`).set("Origin", origin).expect(204);
  const after = photoBody(await admin.get(path).expect(200));
  expect(after).toMatchObject({ title: "New title", categoryId: null, category: null });
  await admin.get(photo.imageUrl).expect(200);
  await admin.delete(path).set("Origin", origin).expect(204);
  await admin.get(path).expect(404);
  await admin.get(photo.imageUrl).expect(404);
  await admin.get(photo.thumbnailUrl).expect(404);
  expect(await readdir(storage.root)).not.toContain(before.imageKey);
  expect(await readdir(storage.root)).not.toContain(before.thumbnailKey);
});

it("scopes reads, writes, category relationships and both media variants to the session family", async () => {
  const foreignCategory = await category("Foreign fixture", outsider);
  const foreignPhoto = photoBody(await upload(png, "foreign.png", outsider).field("categoryId", foreignCategory).expect(201));
  const ownPhoto = photoBody(await upload().expect(201));
  const list = await admin.get(photos).expect(200);
  expect((list.body.data as { id: string }[]).some(({ id }) => id === foreignPhoto.id)).toBe(false);
  const categoryList = await admin.get(categories).expect(200);
  expect((categoryList.body.data as { id: string }[]).some(({ id }) => id === foreignCategory)).toBe(false);
  for (const path of [`${photos}/${foreignPhoto.id}`, foreignPhoto.imageUrl, foreignPhoto.thumbnailUrl,
    `${categories}/${foreignCategory}`]) await admin.get(path).expect(404);
  await admin.patch(`${photos}/${foreignPhoto.id}`).set("Origin", origin).send({ title: "Changed" }).expect(404);
  await admin.delete(`${photos}/${foreignPhoto.id}`).set("Origin", origin).expect(404);
  await admin.patch(`${categories}/${foreignCategory}`).set("Origin", origin).send({ name: "Changed" }).expect(404);
  await admin.delete(`${categories}/${foreignCategory}`).set("Origin", origin).expect(404);
  await admin.get(photos).query({ categoryId: foreignCategory }).expect(404);
  await upload().field("categoryId", foreignCategory).expect(404);
  await admin.patch(`${photos}/${ownPhoto.id}`).set("Origin", origin).send({ categoryId: foreignCategory }).expect(404);
  expect(photoBody(await admin.get(`${photos}/${ownPhoto.id}`).expect(200)).categoryId).toBeNull();
  await outsider.get(foreignPhoto.imageUrl).expect(200);
});

it("allows tablet reads, rejects writes before parsing and denies cached and uncached reads after revocation", async () => {
  const categoryId = await category("Tablet fixture");
  const photo = photoBody(await upload().field("categoryId", categoryId).expect(201));
  const path = `${photos}/${photo.id}`;
  const card = `${categories}/${categoryId}`;
  const { body } = await admin.post("/api/auth/link-codes").set("Origin", origin).expect(201);
  const tablet = request.agent(app);
  const paired = await tablet.post("/api/auth/pair").set("Origin", origin)
    .send({ code: body.data.code, name: "Fictional tablet" }).expect(201);
  for (const url of [photos, path, categories, card, photo.imageUrl, photo.thumbnailUrl]) {
    await request(app).get(url).expect("Cache-Control", "private, no-store").expect(401);
    await tablet.get(url).expect("Cache-Control", "private, no-store").expect(200);
  }
  await tablet.head(photo.thumbnailUrl).expect("Content-Type", "image/webp").expect(200);
  const staging = vi.spyOn(storage, "temporaryDirectory");
  await request(app).post(photos).set("Origin", origin).attach("image", png, "fixture.png").expect(401);
  await tablet.post(photos).set("Origin", origin).set("Content-Type", "multipart/form-data").send("bad").expect(403);
  await admin.post(photos).set("Origin", "https://foreign.example").attach("image", png, "fixture.png").expect(403);
  expect(staging).not.toHaveBeenCalled();
  await tablet.post(categories).set("Origin", origin).send({ name: "Forbidden" }).expect(403);
  await tablet.patch(card).set("Origin", origin).send({ name: "Forbidden" }).expect(403);
  await tablet.patch(path).set("Origin", origin).send({ title: "Forbidden" }).expect(403);
  await tablet.delete(path).set("Origin", origin).expect(403);
  await tablet.delete(card).set("Origin", origin).expect(403);
  await admin.delete(`/api/devices/${paired.body.data.id}`).set("Origin", origin).expect(204);
  for (const url of [photos, photo.imageUrl, photo.thumbnailUrl]) {
    await tablet.get(url).set("If-None-Match", "*").expect("Cache-Control", "private, no-store").expect(401);
  }
  await admin.get(photo.imageUrl).expect(200);
});

it("rejects traversal and linked files and returns 404 for a missing authorized media file", async () => {
  const photo = photoBody(await upload().expect(201));
  const row = await database.photo.findUniqueOrThrow({ where: { id: photo.id, familyId: familyA } });
  await admin.get(`${photos}/..%2f/image`).expect(400);
  await request(app).get(`/${row.imageKey}`).expect(404);
  await expect(storage.open("../outside.webp")).rejects.toThrow("Invalid media key");
  const outside = join(temp, "outside.webp");
  const junction = join(temp, "linked-media");
  await writeFile(outside, png);
  await symlink(storage.root, junction, process.platform === "win32" ? "junction" : "dir");
  await expect(new LocalStorage(junction).checkRoot()).rejects.toThrow("Invalid media directory");
  await unlink(join(storage.root, row.thumbnailKey));
  await admin.get(photo.thumbnailUrl).expect(404);
  await link(outside, join(storage.root, row.thumbnailKey));
  await admin.get(photo.thumbnailUrl).expect(404);
  await admin.get(photo.imageUrl).expect(200);
  await admin.delete(`${photos}/${photo.id}`).set("Origin", origin).expect(204);
});

it("cleans both new files when a real database insert fails", async () => {
  const before = await readdir(storage.root);
  const actor = await database.admin.findUniqueOrThrow({ where: { email: emailA, familyId: familyA } });
  const image = await source().webp().toBuffer();
  const put = vi.spyOn(storage, "put");
  await expect(createPhoto(database, storage, actor, { title: "x".repeat(201) }, { image, thumbnail: image },
    new AbortController().signal)).rejects.toMatchObject({ code: "P2000" });
  expect(put).toHaveBeenCalledTimes(2);
  expect(await readdir(storage.root)).toEqual(before);
});

it("cleans an already written variant when the filesystem fails and preserves files on DB delete failure", async () => {
  const before = await readdir(storage.root);
  const count = await database.photo.count({ where: { familyId: familyA } });
  const originalPut = storage.put.bind(storage);
  let blockedPath = "";
  const put = vi.spyOn(storage, "put").mockImplementationOnce(originalPut).mockImplementationOnce(async (key, bytes) => {
    blockedPath = join(storage.root, key);
    await mkdir(blockedPath);
    await originalPut(key, bytes);
  });
  try {
    await upload().expect(500, { error: { code: "INTERNAL_ERROR", message: "Internal server error." } });
  } finally {
    put.mockRestore();
    if (blockedPath) await rm(blockedPath, { recursive: true, force: true });
  }
  expect(await readdir(storage.root)).toEqual(before);
  expect(await database.photo.count({ where: { familyId: familyA } })).toBe(count);
  const photo = photoBody(await upload().expect(201));
  vi.spyOn(database.photo, "delete").mockRejectedValueOnce(new Error("Fixture database failure"));
  await admin.delete(`${photos}/${photo.id}`).set("Origin", origin).expect(500);
  await admin.get(photo.imageUrl).expect(200);
  await admin.get(photo.thumbnailUrl).expect(200);
});

it("keeps a failed file deletion unreachable after the database delete commits", async () => {
  const photo = photoBody(await upload().expect(201));
  const row = await database.photo.findUniqueOrThrow({ where: { id: photo.id, familyId: familyA } });
  vi.spyOn(storage, "delete").mockRejectedValueOnce(new Error("Fixture filesystem failure"));
  await admin.delete(`${photos}/${photo.id}`).set("Origin", origin).expect(204);
  const entries = await readdir(storage.root);
  expect(entries).toContain(row.imageKey);
  expect(entries).not.toContain(row.thumbnailKey);
  await admin.get(photo.imageUrl).expect(404);
});
