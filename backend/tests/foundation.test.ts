import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as argon2 from "argon2";
import sharp from "sharp";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedDemo } from "../prisma/demo.ts";
import { createApp } from "../src/app.ts";
import { databaseUrl, loadLocalEnv, readConfig } from "../src/config.ts";
import { createDatabase } from "../src/db.ts";

loadLocalEnv();
const testUrl = databaseUrl.safeParse(process.env.TEST_DATABASE_URL);
if (!testUrl.success) {
  throw new Error("Set TEST_DATABASE_URL to the separate local test database.");
}
const target = new URL(testUrl.data);
if (target.hostname !== "127.0.0.1" || target.pathname !== "/storykeeper_test") {
  throw new Error("Tests require a loopback PostgreSQL database named storykeeper_test.");
}

const database = createDatabase(testUrl.data);
const origin = "http://localhost:3000";
const config = {
  APP_ORIGIN: origin, PAIRING_SECRET: randomBytes(32).toString("base64url"),
  MEDIA_ROOT: join(tmpdir(), `storykeeper-foundation-${randomUUID()}`),
};
const app = createApp(database, config);
const families = [randomUUID(), randomUUID()];
const [familyA, familyB] = families;
const emailA = `${familyA}@storykeeper.example`;
const emailB = `${familyB}@storykeeper.example`;
const password = randomBytes(24).toString("base64url");

beforeAll(async () => {
  await seedDemo(database, familyA, emailA, password);
  await seedDemo(database, familyB, emailB, password);
});

afterAll(async () => {
  try {
    await database.$transaction([
      database.song.deleteMany({ where: { familyId: { in: families } } }),
      database.device.deleteMany({ where: { familyId: { in: families } } }),
      database.admin.deleteMany({ where: { familyId: { in: families } } }),
      database.category.deleteMany({ where: { familyId: { in: families } } }),
      database.slideshowSettings.deleteMany({ where: { familyId: { in: families } } }),
      database.family.deleteMany({ where: { id: { in: families } } }),
    ]);
  } finally {
    await database.$disconnect();
  }
});

function checkViolation(constraint: string) {
  return {
    code: "P2010",
    meta: {
      driverAdapterError: {
        cause: { code: "23514", message: expect.stringContaining(constraint) },
      },
    },
  };
}

describe("foundation HTTP", () => {
  it("returns the OpenAPI success body with a live database", async () => {
    await request(app).get("/api/health").expect("Cache-Control", "no-store")
      .expect(200, { data: { status: "ok" } });
  });

  it("returns a generic 503 when the database is unavailable", async () => {
    const unavailable = new URL(testUrl.data);
    unavailable.pathname = `/missing_${randomUUID()}`;
    const disconnected = createDatabase(unavailable.href);
    try {
      await request(createApp(disconnected, config)).get("/api/health").expect("Cache-Control", "no-store")
        .expect(503, { error: { code: "DATABASE_UNAVAILABLE", message: "Database unavailable." } });
    } finally {
      await disconnected.$disconnect();
    }
  });

  it("returns JSON for an unknown route", async () => {
    await request(app).get("/api/unknown").expect(404, {
      error: { code: "NOT_FOUND", message: "Route not found." },
    });
  });

  it("rejects unsafe requests with missing, foreign, or null Origin", async () => {
    await request(app).post("/api/health").expect(403);
    await request(app).post("/api/health").set("Origin", "https://foreign.example").expect(403);
    await request(app).post("/api/health").set("Origin", "null").expect(403);
    await request(app).post("/api/health").set("Origin", origin).expect(404);
  });

  it("accepts Railway-style health probes without trusting forwarded headers", async () => {
    const publicOrigin = "https://storykeeper.example";
    const productionApp = createApp(database, { ...config, APP_ORIGIN: publicOrigin });
    expect(productionApp.get("trust proxy")).toBe(false);
    await request(productionApp).get("/api/health").set("Host", "healthcheck.railway.app")
      .expect(200, { data: { status: "ok" } });
    await request(productionApp).post("/api/health").set("Origin", "https://foreign.example")
      .set("X-Forwarded-Proto", "https").set("X-Forwarded-Host", "storykeeper.example").expect(403);
    await request(productionApp).post("/api/health").set("Origin", publicOrigin).expect(404);
  });
});

describe("seed and migration", () => {
  it("seeds two distinct families and preserves the original admin password on repeat", async () => {
    const replacement = randomBytes(24).toString("base64url");
    await Promise.all([
      seedDemo(database, familyA, emailA, replacement),
      seedDemo(database, familyA, emailA, replacement),
    ]);

    const admins = await database.admin.findMany({ where: { familyId: { in: families } } });
    expect(admins.map(({ email, familyId }) => ({ email, familyId }))).toEqual(expect.arrayContaining([
      { email: emailA, familyId: familyA }, { email: emailB, familyId: familyB },
    ]));
    expect(admins).toHaveLength(2);
    for (const { passwordHash } of admins) {
      expect(passwordHash.startsWith("$argon2id$")).toBe(true);
      expect(await argon2.verify(passwordHash, password)).toBe(true);
    }
    expect(await database.category.count({ where: { familyId: familyA } })).toBe(2);
    expect(await database.slideshowSettings.findUnique({ where: { familyId: familyA } })).toEqual({
      familyId: familyA, displayDuration: 5, autoplay: true, backgroundSongId: null,
    });
  });

  it("refuses an admin email belonging to the other family", async () => {
    await expect(seedDemo(database, familyA, emailB, password)).rejects.toThrow("belongs to another family");
    expect(await database.admin.count({ where: { familyId: familyA, email: emailB } })).toBe(0);
  });

  it("rejects sessions without exactly one actor", async () => {
    const admin = await database.admin.findUniqueOrThrow({ where: { email: emailA } });
    const device = await database.device.create({ data: { familyId: familyA, name: "Fixture tablet" } });
    for (const [adminId, deviceId] of [[null, null], [admin.id, device.id]]) {
      await expect(database.$executeRaw`
        INSERT INTO sessions (id, token_hash, admin_id, device_id, expires_at)
        VALUES (${randomUUID()}::uuid, repeat('x', 64), ${adminId}::uuid, ${deviceId}::uuid, now())
      `).rejects.toMatchObject(checkViolation("sessions_exactly_one_actor_check"));
    }
  });

  it("rejects slideshow durations outside 1–60", async () => {
    for (const duration of [0, 61]) {
      await expect(database.$executeRaw`
        UPDATE slideshow_settings SET display_duration = ${duration} WHERE family_id = ${familyA}::uuid
      `).rejects.toMatchObject(checkViolation("slideshow_settings_duration_check"));
    }
  });

  it("rejects a song with only one cover key", async () => {
    await expect(database.$executeRaw`
      INSERT INTO songs (id, family_id, title, audio_key, cover_key, updated_at)
      VALUES (${randomUUID()}::uuid, ${familyA}::uuid, 'Fixture song', ${randomUUID()}, ${randomUUID()}, now())
    `).rejects.toMatchObject(checkViolation("songs_cover_keys_check"));
  });
});

it("creates a WebP image using the installed Sharp native binary", async () => {
  const image = await sharp({
    create: { width: 2, height: 2, channels: 3, background: "white" },
  }).webp().toBuffer();
  expect(await sharp(image).metadata()).toMatchObject({ format: "webp", width: 2, height: 2 });
});

it("validates exact origins and rejects short pairing secrets without exposing their values", () => {
  const valid = {
    DATABASE_URL: testUrl.data,
    NODE_ENV: "test",
    APP_ORIGIN: origin,
    MEDIA_ROOT: "./media-data",
    PAIRING_SECRET: randomBytes(32).toString("base64url"),
  };
  expect(readConfig(valid).PORT).toBe(3000);
  expect(() => readConfig({ ...valid, APP_ORIGIN: `${origin}/` })).toThrow("(APP_ORIGIN)");
  expect(() => readConfig({ ...valid, PAIRING_SECRET: "dGVzdA" })).toThrow("(PAIRING_SECRET)");
});

it("accepts production settings and the injected port without local database variables", () => {
  expect(readConfig({
    DATABASE_URL: "postgresql://storykeeper@postgres.railway.internal:5432/railway",
    NODE_ENV: "production",
    APP_ORIGIN: "https://storykeeper.example",
    PORT: "8080",
    MEDIA_ROOT: "/data/media",
    PAIRING_SECRET: randomBytes(32).toString("base64url"),
  })).toMatchObject({ NODE_ENV: "production", PORT: 8080, MEDIA_ROOT: "/data/media" });
});
