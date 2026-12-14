import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, readdir, realpath, rm, stat, unlink, utimes, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import request from "supertest";
import type { Response } from "supertest";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { seedDemoPortraits } from "../prisma/demo-portraits.ts";
import { seedDemo } from "../prisma/demo.ts";
import { createApp } from "../src/app.ts";
import { databaseUrl, loadLocalEnv } from "../src/config.ts";
import { createDatabase } from "../src/db.ts";
import { getMemberMediaKeys, replacePortrait } from "../src/modules/family/service.ts";
import { createSong, getCoverKeys, replaceCover } from "../src/modules/music/service.ts";
import { maxImageBytes } from "../src/storage/images.ts";
import { LocalStorage } from "../src/storage/local.ts";
import { maxAudioBytes } from "../src/storage/mp3.ts";

loadLocalEnv();
const testUrl = new URL(databaseUrl.parse(process.env.TEST_DATABASE_URL));
if (testUrl.hostname !== "127.0.0.1" || testUrl.port !== "5433" || testUrl.pathname !== "/storykeeper_test") {
  throw new Error("Family and music tests require the isolated local storykeeper_test database on port 5433.");
}

const database = createDatabase(testUrl.href);
const origin = "http://localhost:3000";
const familyA = randomUUID();
const familyB = randomUUID();
const families = { familyId: { in: [familyA, familyB] } };
const password = randomBytes(24).toString("base64url");
const family = "/api/family";
const music = "/api/music";
const signal = new AbortController().signal;
let temp: string;
let storage: LocalStorage;
let app: ReturnType<typeof createApp>;
let admin: ReturnType<typeof request.agent>;
let outsider: ReturnType<typeof request.agent>;
let portrait: Buffer;
let replacement: Buffer;

// MPEG-1 Layer III, 128 kbps, 44.1 kHz mono. Zeroed side info and main data encode silence.
const frame = Buffer.alloc(417);
Buffer.from([0xff, 0xfb, 0x90, 0xc0]).copy(frame);
const id3v2 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0]);
const id3v1 = Buffer.alloc(128);
id3v1.write("TAG");
const audio = Buffer.concat([id3v2, ...Array<Buffer>(45).fill(frame), id3v1]);

beforeAll(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "storykeeper-t04-")));
  storage = new LocalStorage(join(temp, "media"));
  await storage.initialize();
  app = createApp(database, { APP_ORIGIN: origin, MEDIA_ROOT: storage.root,
    PAIRING_SECRET: randomBytes(32).toString("base64url") }, storage);
  portrait = await sharp({ create: { width: 900, height: 450, channels: 3, background: "blue" } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer();
  replacement = await sharp({ create: { width: 24, height: 12, channels: 3, background: "green" } }).png().toBuffer();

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

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  try {
    await database.$transaction([
      database.familyMember.deleteMany({ where: families }),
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
    if (temp) await rm(temp, { recursive: true, force: true });
  }
});

function createPortrait(name = "Fictional Robin", source = portrait, client = admin) {
  return client.post(family).set("Origin", origin).field("name", name).field("relationship", "Cousin")
    .attach("image", source, { filename: "fixture.data", contentType: "application/octet-stream" });
}

function uploadSong(title = "Fictional melody", source = audio, client = admin) {
  return client.post(music).set("Origin", origin).field("title", title)
    .attach("audio", source, { filename: "fixture.data", contentType: "application/octet-stream" });
}

function member({ body }: Response) {
  return body.data as { id: string; imageUrl: string; thumbnailUrl: string };
}

function song({ body }: Response) {
  return body.data as { id: string; audioUrl: string; coverUrl: string | null; thumbnailUrl: string | null };
}

async function pairedTablet() {
  const { body } = await admin.post("/api/auth/link-codes").set("Origin", origin).expect(201);
  const tablet = request.agent(app);
  const paired = await tablet.post("/api/auth/pair").set("Origin", origin)
    .send({ code: body.data.code, name: "Fictional Tablet" }).expect(201);
  return { tablet, deviceId: paired.body.data.id as string };
}

it("creates and preserves four distinct fictional demo portraits on reseed", async () => {
  const before = await readdir(storage.root);
  await seedDemoPortraits(database, storage, familyA);
  const { body } = await admin.get(family).expect(200);
  expect(body.data.map((entry: { name: string }) => entry.name)).toEqual([
    "Ada Linden", "Ben Linden", "Clara Linden", "David Linden",
  ]);
  for (const { thumbnailUrl } of body.data as { thumbnailUrl: string }[]) {
    const thumbnail = await admin.get(thumbnailUrl).expect(200).expect("Content-Type", "image/webp");
    expect(await sharp(thumbnail.body).metadata()).toMatchObject({ width: 400, height: 400 });
  }
  const seeded = await readdir(storage.root);
  expect(seeded.length).toBe(before.length + 8);
  await seedDemoPortraits(database, storage, familyA);
  expect(await readdir(storage.root)).toEqual(seeded);
});

it("lists, edits, replaces, and deletes members, with shared portrait processing", async () => {
  const created = await createPortrait().field("description", "Fictional description").expect(201);
  const { id, imageUrl, thumbnailUrl } = member(created);
  const url = `${family}/${id}`;
  expect(created.body.data).toEqual({ id, name: "Fictional Robin", relationship: "Cousin",
    description: "Fictional description", imageUrl, thumbnailUrl, createdAt: expect.any(String), updatedAt: expect.any(String) });
  const duplicate = member(await createPortrait().expect(201));
  const listed = await admin.get(family).expect(200);
  expect(listed.body.data.filter((entry: { name: string }) => entry.name === "Fictional Robin")
    .map((entry: { id: string }) => entry.id)).toEqual([id, duplicate.id].sort());

  for (const [media, width, height] of [[imageUrl, 450, 900], [thumbnailUrl, 200, 400]] as const) {
    const image = await admin.get(media).expect(200).expect("Content-Type", "image/webp")
      .expect("X-Content-Type-Options", "nosniff").expect("Cache-Control", "private, no-store");
    expect(await sharp(image.body).metadata()).toMatchObject({ format: "webp", width, height });
    expect((await sharp(image.body).metadata()).exif).toBeUndefined();
  }

  const edited = await admin.patch(url).set("Origin", origin).send({ relationship: "Sibling", description: null }).expect(200);
  expect(edited.body.data).toMatchObject({ name: "Fictional Robin", relationship: "Sibling", description: null });
  await admin.get(url).expect(200, edited.body);
  const old = await getMemberMediaKeys(database, familyA, id);
  await admin.put(imageUrl).set("Origin", origin).attach("image", replacement, "fiction.png").expect(200);
  const newKeys = await getMemberMediaKeys(database, familyA, id);
  const entries = await readdir(storage.root);
  expect(entries).not.toContain(old.imageKey);
  expect(entries).not.toContain(old.thumbnailKey);
  const image = await admin.get(imageUrl).expect(200);
  expect(await sharp(image.body).metadata()).toMatchObject({ width: 24, height: 12 });
  await admin.delete(url).set("Origin", origin).expect(204);
  expect(await readdir(storage.root)).toEqual(entries.filter((key) => !Object.values(newKeys).includes(key)));
  await admin.get(url).expect(404);
  await admin.get(imageUrl).expect(404);
  await admin.get(thumbnailUrl).expect(404);
});

it("validates portrait fields, bytes, and replacement inputs without changing existing media", async () => {
  const { id, imageUrl } = member(await createPortrait().expect(201));
  const before = await readdir(storage.root);
  await admin.post(family).set("Origin", origin).field("name", "Fictional").field("relationship", "Sibling").expect(400);
  await createPortrait(" ").expect(400);
  await createPortrait().field("familyId", familyB).expect(400);
  await createPortrait("Another", Buffer.from("<svg/>")).expect(415);
  await admin.patch(`${family}/${id}`).set("Origin", origin).send({}).expect(400);
  await admin.put(imageUrl).set("Origin", origin).field("description", "unexpected")
    .attach("image", replacement, "fiction.png").expect(400);
  await admin.put(imageUrl).set("Origin", origin).attach("image", Buffer.from("89504e470d0a1a0a", "hex"), "fiction.png")
    .expect(422);
  expect(await readdir(storage.root)).toEqual(before);
  await admin.get(imageUrl).expect(200);
});

it("creates songs with optional covers, edits metadata and clears the slideshow reference on deletion", async () => {
  const plain = song(await uploadSong("Fictional Zebra").expect(201));
  expect(plain).toMatchObject({ artist: null, coverUrl: null, thumbnailUrl: null });
  await admin.get(`${music}/${plain.id}/cover`).expect(404);
  await admin.get(`${music}/${plain.id}/thumbnail`).expect(404);
  const created = await uploadSong("Fictional Apple").field("artist", "Fictional singer")
    .attach("cover", portrait, "fiction.jpg").expect(201);
  const { id, audioUrl, coverUrl, thumbnailUrl } = song(created);
  const url = `${music}/${id}`;
  expect(created.body.data).toEqual({ id, title: "Fictional Apple", artist: "Fictional singer", audioUrl,
    coverUrl: `${url}/cover`, thumbnailUrl: `${url}/thumbnail`, createdAt: expect.any(String), updatedAt: expect.any(String) });
  const listed = await admin.get(music).expect(200);
  expect(listed.body.data.filter((entry: { id: string }) => [id, plain.id].includes(entry.id))
    .map((entry: { id: string }) => entry.id)).toEqual([id, plain.id]);
  const patched = await admin.patch(url).set("Origin", origin).send({ artist: null }).expect(200);
  expect(patched.body.data).toMatchObject({ title: "Fictional Apple", artist: null, audioUrl });
  await admin.get(url).expect(200, patched.body);
  await admin.put(audioUrl).set("Origin", origin).attach("audio", audio, "fiction.mp3").expect(404);
  await admin.patch(url).set("Origin", origin).send({ audioUrl: plain.audioUrl }).expect(400);

  const row = await database.song.findUniqueOrThrow({ where: { id, familyId: familyA } });
  const entries = await readdir(storage.root);
  await database.slideshowSettings.update({ where: { familyId: familyA }, data: { backgroundSongId: id } });
  const otherSong = song(await uploadSong("Fictional outsider song", audio, outsider).expect(201));
  await database.slideshowSettings.update({ where: { familyId: familyB }, data: { backgroundSongId: otherSong.id } });
  await admin.delete(url).set("Origin", origin).expect(204);
  expect(await database.slideshowSettings.findUnique({ where: { familyId: familyA } })).toMatchObject({ backgroundSongId: null });
  expect(await database.slideshowSettings.findUnique({ where: { familyId: familyB } }))
    .toMatchObject({ backgroundSongId: otherSong.id });
  const after = await readdir(storage.root);
  for (const key of [row.audioKey, row.coverKey, row.coverThumbKey]) {
    expect(entries).toContain(key);
    expect(after).not.toContain(key);
  }
  await admin.get(audioUrl).expect(404);
  await admin.get(coverUrl!).expect(404);
  await admin.get(thumbnailUrl!).expect(404);
});

it("sets, replaces, and removes album art without replacing the audio", async () => {
  const { id, audioUrl } = song(await uploadSong().expect(201));
  const url = `${music}/${id}`;
  const set = song(await admin.put(`${url}/cover`).set("Origin", origin).attach("cover", portrait, "fiction.jpg").expect(200));
  const coverUrl = set.coverUrl!;
  const thumbnailUrl = set.thumbnailUrl!;
  for (const [media, width, height] of [[coverUrl, 450, 900], [thumbnailUrl, 200, 400]] as const) {
    const result = await admin.get(media).expect(200).expect("Content-Type", "image/webp");
    expect(await sharp(result.body).metadata()).toMatchObject({ width, height });
  }
  const old = await getCoverKeys(database, familyA, id);
  await admin.put(coverUrl).set("Origin", origin).attach("cover", replacement, "fiction.png").expect(200);
  const current = await getCoverKeys(database, familyA, id);
  const entries = await readdir(storage.root);
  expect(entries).not.toContain(old.coverKey);
  expect(entries).not.toContain(old.coverThumbKey);
  await admin.put(coverUrl).set("Origin", origin).attach("cover", Buffer.from("<svg/>"), "fiction.png").expect(415);
  expect(await readdir(storage.root)).toEqual(entries);
  await admin.delete(coverUrl).set("Origin", origin).expect(204);
  await admin.delete(coverUrl).set("Origin", origin).expect(204);
  expect(await readdir(storage.root)).toEqual(entries.filter((key) => !Object.values(current).includes(key)));
  const get = await admin.get(url).expect(200);
  expect(get.body.data).toMatchObject({ coverUrl: null, thumbnailUrl: null });
  await admin.get(coverUrl).expect(404);
  await admin.get(thumbnailUrl).expect(404);
  await admin.get(audioUrl).expect(200, audio);
});

it("rejects foreign formats, ID3 without frames, corrupt or truncated streams, invalid covers and oversized parts", async () => {
  const before = await readdir(storage.root);
  await admin.post(music).set("Origin", origin).field("title", "Fictional")
    .attach("audio", Buffer.from("RIFF not an MP3"), { filename: "fake.mp3", contentType: "audio/mpeg" }).expect(415);
  await uploadSong("Tag only", id3v2).expect(422);
  await uploadSong("Truncated", Buffer.concat([frame, frame.subarray(0, 50)])).expect(422);
  await uploadSong("Corrupt", Buffer.concat([frame, Buffer.from("GARBAGE"), frame])).expect(422);
  const corruptPayload = Buffer.from(frame);
  corruptPayload.fill(255, 6, 21);
  await uploadSong("Invalid Layer III side information", Buffer.concat([frame, corruptPayload, frame])).expect(422);
  await uploadSong("Impossible MPEG rate", Buffer.from([0xff, 0xfb, 0xfc, 0xc0])).expect(422);
  await uploadSong("Oversized", Buffer.alloc(maxAudioBytes + 1)).expect(413);
  await uploadSong("Invalid cover").attach("cover", Buffer.from("<svg/>"), "fiction.png").expect(415);
  await uploadSong("Oversized cover").attach("cover", Buffer.alloc(maxImageBytes + 1), "fiction.png").expect(413);
  await uploadSong("Another").field("familyId", familyB).expect(400);
  await admin.post(music).set("Origin", origin).field("title", "Missing audio").expect(400);
  expect(await readdir(storage.root)).toEqual(before);
});

it("accepts an MP3 exactly at the 50 MiB limit with a cover", async () => {
  const tagBytes = maxAudioBytes - id3v2.length - frame.length * 3;
  const atLimit = Buffer.alloc(maxAudioBytes);
  id3v2.copy(atLimit);
  for (let byte = 0; byte < 4; byte++) atLimit[9 - byte] = (tagBytes >> (7 * byte)) & 0x7f;
  for (let offset = id3v2.length + tagBytes; offset < atLimit.length; offset += frame.length) frame.copy(atLimit, offset);
  const { audioUrl } = song(await uploadSong("Fictional 50 MiB file", atLimit)
    .attach("cover", replacement, "fiction.png").expect(201));
  await admin.head(audioUrl).expect(200).expect("Content-Length", String(maxAudioBytes));
  await admin.get(audioUrl).set("Range", "bytes=-4").expect(206).expect("Content-Length", "4");
});

it("stops staging an oversized cover while the multipart body is still open", async () => {
  const login = await request(app).post("/api/auth/login").set("Origin", origin)
    .send({ email: `${familyA}@storykeeper.example`, password }).expect(200);
  const cookie = (login.headers["set-cookie"] as unknown as string[])[0].split(";")[0];
  const before = await readdir(storage.root);
  const server = app.listen(0, "127.0.0.1");
  try {
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Fixture server did not start.");
    const upload = httpRequest({ host: "127.0.0.1", port: address.port, path: music, method: "POST",
      headers: { Origin: origin, Cookie: cookie, "Content-Type": "multipart/form-data; boundary=fixture" } });
    const received = once(upload, "response");
    try {
      upload.write('--fixture\r\nContent-Disposition: form-data; name="cover"; filename="fiction.png"\r\n\r\n');
      upload.write(Buffer.alloc(maxImageBytes - 65_536));
      let stagedDirectory = "";
      await vi.waitFor(async () => {
        const [directory] = (await readdir(storage.root)).filter((name) => name.startsWith(".upload-"));
        expect(directory).toBeTruthy();
        stagedDirectory = join(storage.root, directory);
        const [file] = await readdir(stagedDirectory);
        expect(file).toBeTruthy();
        expect((await stat(join(stagedDirectory, file))).size).toBeGreaterThan(24 * 1024 * 1024);
      });
      upload.write(Buffer.alloc(131_072));
      await vi.waitFor(async () => expect(await readdir(stagedDirectory)).toEqual([]));
      upload.end("\r\n--fixture--\r\n");
      const [response] = await received;
      const drained = once(response, "end");
      response.resume();
      expect(response.statusCode).toBe(413);
      await drained;
      expect(await readdir(storage.root)).toEqual(before);
    } finally {
      upload.destroy();
      await received.catch(() => {});
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
});

it("accepts stereo variable-bitrate MPEG-1 and lower-rate MPEG-2 frames", async () => {
  const mpeg1 = Buffer.alloc(417);
  const padded = Buffer.alloc(523);
  const mpeg2 = Buffer.alloc(72);
  Buffer.from([0xff, 0xfb, 0x90, 0]).copy(mpeg1);
  Buffer.from([0xff, 0xfb, 0xa2, 0]).copy(padded);
  Buffer.from([0xff, 0xf3, 0x34, 0xc0]).copy(mpeg2);
  const variable = Buffer.concat([mpeg1, mpeg1, padded, padded, mpeg1]);
  await uploadSong("Fictional VBR stereo", variable).expect(201);
  await uploadSong("Fictional MPEG-2 mono", Buffer.concat(Array<Buffer>(5).fill(mpeg2))).expect(201);
});

it("serves full, closed, open-ended, clamped and suffix byte responses", async () => {
  const { audioUrl } = song(await uploadSong().expect(201));
  const length = audio.length;
  const full = await admin.get(audioUrl).expect(200).expect("Content-Type", "audio/mpeg")
    .expect("Cache-Control", "private, no-store").expect("Accept-Ranges", "bytes")
    .expect("X-Content-Type-Options", "nosniff").expect("Content-Length", String(length));
  expect(full.body).toEqual(audio);
  expect(full.headers["content-range"]).toBeUndefined();
  for (const [header, start, end] of [
    ["bytes=0-63", 0, 63], ["bytes=9-9", 9, 9], [`bytes=${length - 4}-`, length - 4, length - 1],
    [`bytes=${length - 4}-9999999999999999999999`, length - 4, length - 1],
    ["bytes=-31", length - 31, length - 1], ["BYTES=-9999999999999999999999", 0, length - 1],
  ] as const) {
    const partial = await admin.get(audioUrl).set("Range", header).expect(206).expect("Content-Type", "audio/mpeg")
      .expect("Content-Length", String(end - start + 1)).expect("Content-Range", `bytes ${start}-${end}/${length}`)
      .expect("Accept-Ranges", "bytes").expect("Cache-Control", "private, no-store");
    expect(partial.body).toEqual(audio.subarray(start, end + 1));
  }
  await admin.head(audioUrl).set("Range", "bytes=0-1").expect(200).expect("Content-Length", String(length));
  await admin.get(audioUrl).set("Range", "bytes=0-1").set("If-Range", '"unknown"').expect(200);
});

it("returns 416 with the full size for malformed, multiple and unsatisfiable ranges", async () => {
  const { audioUrl } = song(await uploadSong().expect(201));
  for (const range of ["bytes=4-2", "bytes=-0", "bytes=-", "bytes=x-y", "", "items=0-1", "bytes=0-1,4-7",
    `bytes=${audio.length}-`, "bytes=9999999999999999999999-"]) {
    await admin.get(audioUrl).set("Range", range).expect(416).expect("Content-Range", `bytes */${audio.length}`)
      .expect("Accept-Ranges", "bytes").expect("Content-Length", "0").expect("Cache-Control", "private, no-store");
  }
});

it("enforces authentication, family isolation, admin-only writes, Origin and revocation for all media", async () => {
  const person = member(await createPortrait().expect(201));
  const track = song(await uploadSong().attach("cover", portrait, "fiction.jpg").expect(201));
  const { tablet, deviceId } = await pairedTablet();
  const visitor = request(app);
  const outsiderMember = member(await createPortrait("Other fictional member", portrait, outsider).expect(201));
  const outsiderSong = song(await uploadSong("Other fictional track", audio, outsider).expect(201));
  const memberUrl = `${family}/${person.id}`;
  const songUrl = `${music}/${track.id}`;
  const media = [person.imageUrl, person.thumbnailUrl, track.audioUrl, track.coverUrl!, track.thumbnailUrl!];
  for (const url of [family, music, memberUrl, songUrl, ...media]) {
    await visitor.get(url).expect(401);
    await tablet.get(url).expect(200);
    if (url !== family && url !== music) await outsider.get(url).expect(404);
  }
  await tablet.get(track.audioUrl).set("Range", "bytes=0-3").expect(206);
  const listing = await tablet.get(family).expect(200);
  expect(listing.body.data).not.toContainEqual(expect.objectContaining({ id: outsiderMember.id }));
  const tracks = await tablet.get(music).expect(200);
  expect(tracks.body.data).not.toContainEqual(expect.objectContaining({ id: outsiderSong.id }));

  const staged = vi.spyOn(storage, "temporaryDirectory");
  await createPortrait("Tablet", portrait, tablet).expect(403);
  await uploadSong("Tablet", audio, tablet).expect(403);
  for (const [url, path] of [[person.imageUrl, "image"], [track.coverUrl!, "cover"]]) {
    await tablet.put(url).set("Origin", origin).attach(path, portrait, "fiction.jpg").expect(403);
    await outsider.put(url).set("Origin", origin).attach(path, portrait, "fiction.jpg").expect(404);
  }
  for (const [url, patch] of [[memberUrl, { name: "Fictional" }], [songUrl, { title: "Fictional" }]] as const) {
    await tablet.patch(url).set("Origin", origin).send(patch).expect(403);
    await outsider.patch(url).set("Origin", origin).send(patch).expect(404);
    await admin.patch(url).set("Origin", "https://foreign.example").send(patch).expect(403);
  }
  for (const url of [memberUrl, songUrl, track.coverUrl!]) {
    await tablet.delete(url).set("Origin", origin).expect(403);
    await outsider.delete(url).set("Origin", origin).expect(404);
  }
  expect(staged).not.toHaveBeenCalled();
  await admin.delete(`/api/devices/${deviceId}`).set("Origin", origin).expect(204);
  for (const url of media) await tablet.get(url).set("Range", "bytes=0-3").expect(401);
  await admin.get(track.audioUrl).set("Range", "bytes=0-3").expect(206);
});

it("cleans failed song uploads and preserves existing song files on failed DB deletion", async () => {
  const before = await readdir(storage.root);
  const audioPath = join(temp, "fictional.mp3");
  await writeFile(audioPath, audio);
  const webp = await sharp(replacement).webp().toBuffer();
  await expect(createSong(database, storage, familyA, { title: "x".repeat(201) }, audioPath,
    { image: webp, thumbnail: webp }, signal)).rejects.toMatchObject({ code: "P2000" });
  expect(await readdir(storage.root)).toEqual(before);

  const originalPut = storage.put.bind(storage);
  vi.spyOn(storage, "put").mockImplementationOnce(originalPut).mockRejectedValueOnce(new Error("Fixture storage failure"));
  await uploadSong().attach("cover", portrait, "fiction.jpg").expect(500);
  expect(await readdir(storage.root)).toEqual(before);
  const created = song(await uploadSong().attach("cover", portrait, "fiction.jpg").expect(201));
  vi.spyOn(database.song, "delete").mockRejectedValueOnce(new Error("Fixture DB failure"));
  await admin.delete(`${music}/${created.id}`).set("Origin", origin).expect(500);
  await admin.get(created.audioUrl).expect(200);
  await admin.get(created.coverUrl!).expect(200);
});

it("rejects stale portrait and cover replacements and preserves current files if a write fails", async () => {
  const person = member(await createPortrait().expect(201));
  const track = song(await uploadSong().attach("cover", portrait, "fiction.jpg").expect(201));
  const oldPortrait = await getMemberMediaKeys(database, familyA, person.id);
  const oldCover = await getCoverKeys(database, familyA, track.id);
  await admin.put(person.imageUrl).set("Origin", origin).attach("image", replacement, "fiction.png").expect(200);
  await admin.put(track.coverUrl!).set("Origin", origin).attach("cover", replacement, "fiction.png").expect(200);
  const before = await readdir(storage.root);
  const webp = await sharp(replacement).webp().toBuffer();
  const files = { image: webp, thumbnail: webp };
  await expect(replacePortrait(database, storage, familyA, person.id, oldPortrait, files, signal))
    .rejects.toMatchObject({ status: 409 });
  await expect(replaceCover(database, storage, familyA, track.id, oldCover, files, signal))
    .rejects.toMatchObject({ status: 409 });
  expect(await readdir(storage.root)).toEqual(before);

  const originalPut = storage.put.bind(storage);
  vi.spyOn(storage, "put").mockImplementationOnce(originalPut).mockRejectedValueOnce(new Error("Fixture storage failure"));
  await admin.put(person.imageUrl).set("Origin", origin).attach("image", portrait, "fiction.jpg").expect(500);
  expect(await readdir(storage.root)).toEqual(before);
  const image = await admin.get(person.imageUrl).expect(200);
  expect(await sharp(image.body).metadata()).toMatchObject({ width: 24, height: 12 });
});

it.each(["portrait", "cover"] as const)("cleans new %s files when deletion wins during replacement", async (variant) => {
  const before = await readdir(storage.root);
  const [mediaUrl, deleteUrl] = variant === "portrait"
    ? await createPortrait().expect(201).then((response) => {
      const { id, imageUrl } = member(response);
      return [imageUrl, `${family}/${id}`];
    })
    : await uploadSong().attach("cover", portrait, "fiction.jpg").expect(201).then((response) => {
      const { id, coverUrl } = song(response);
      return [coverUrl!, `${music}/${id}`];
    });
  const staged = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const put = storage.put.bind(storage);
  vi.spyOn(storage, "put").mockImplementationOnce(async (key, input) => {
    await put(key, input);
    staged.resolve();
    await resume.promise;
  });
  const replacing = admin.put(mediaUrl).set("Origin", origin)
    .attach(variant === "portrait" ? "image" : "cover", replacement, "fiction.png").then((response) => response);
  try {
    await Promise.race([staged.promise, replacing.then(() => { throw new Error("Replacement finished before staging."); })]);
    await admin.delete(deleteUrl).set("Origin", origin).expect(204);
  } finally {
    resume.resolve();
    await replacing;
  }
  expect((await replacing).status).toBe(404);
  await admin.get(mediaUrl).expect(404);
  expect(await readdir(storage.root)).toEqual(before);
});

it("keeps failed file deletions private and returns 404 for a missing audio file", async () => {
  const { id, audioUrl, coverUrl } = song(await uploadSong().attach("cover", portrait, "fiction.jpg").expect(201));
  const { audioKey, coverKey, coverThumbKey } = await database.song.findUniqueOrThrow({ where: { id, familyId: familyA } });
  await unlink(join(storage.root, audioKey));
  await admin.get(audioUrl).set("Range", "bytes=0-3").expect(404);
  vi.spyOn(storage, "delete").mockImplementationOnce(async () => { throw new Error("Fixture storage failure"); });
  await admin.delete(coverUrl!).set("Origin", origin).expect(204);
  const entries = await readdir(storage.root);
  expect(entries).toContain(coverKey);
  expect(entries).not.toContain(coverThumbKey);
  await admin.get(coverUrl!).expect(404);
  await request(app).get(`/${coverKey}`).expect(404);
  await expect(storage.open("../fiction.mp3")).rejects.toThrow("Invalid media key");
});

it("finds stale orphaned MP3s in the cleanup CLI while preserving referenced audio", async () => {
  const { id, audioUrl } = song(await uploadSong().expect(201));
  const { audioKey } = await database.song.findUniqueOrThrow({ where: { id, familyId: familyA } });
  const orphan = `${randomUUID()}.mp3`;
  await storage.put(orphan, audio);
  const stale = new Date(Date.now() - 48 * 60 * 60_000);
  for (const key of [orphan, audioKey]) await utimes(join(storage.root, key), stale, stale);
  const cleanup = (args: string[]) => promisify(execFile)(
    process.execPath, ["src/storage/cleanup.ts", ...args],
    { env: { ...process.env, DATABASE_URL: testUrl.href, MEDIA_ROOT: storage.root, APP_ORIGIN: origin,
      NODE_ENV: "test", PAIRING_SECRET: randomBytes(32).toString("base64url") } },
  );
  expect((await cleanup([])).stdout).toContain("Found 1 stale media entries.");
  expect(await readdir(storage.root)).toContain(orphan);
  expect((await cleanup(["--apply"])).stdout).toContain("Removed 1 stale media entries.");
  expect(await readdir(storage.root)).not.toContain(orphan);
  await admin.get(audioUrl).expect(200);
});
