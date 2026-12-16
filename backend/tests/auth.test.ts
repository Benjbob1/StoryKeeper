import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import * as argon2 from "argon2";
import request from "supertest";
import type { Response } from "supertest";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DemoPasswordError, seedDemo } from "../prisma/demo.ts";
import { createApp } from "../src/app.ts";
import { databaseUrl, loadLocalEnv, readConfig } from "../src/config.ts";
import { createDatabase } from "../src/db.ts";
import type { Prisma } from "../src/generated/prisma/client.ts";
import { pair, validateDemoPairing } from "../src/modules/auth/service.ts";

vi.mock("node:crypto", { spy: true });

loadLocalEnv();
const testUrl = databaseUrl.safeParse(process.env.TEST_DATABASE_URL);
if (!testUrl.success) throw new Error("Set TEST_DATABASE_URL to the separate local test database.");
const target = new URL(testUrl.data);
if (target.hostname !== "127.0.0.1" || target.pathname !== "/storykeeper_test") {
  throw new Error("Tests require a loopback PostgreSQL database named storykeeper_test.");
}

const database = createDatabase(testUrl.data);
const familyA = randomUUID();
const familyB = randomUUID();
const familyIds = [familyA, familyB];
const emailA = `${familyA}@storykeeper.example`;
const emailB = `${familyB}@storykeeper.example`;
const password = randomBytes(24).toString("base64url");
const origin = "http://localhost:3000";
const config = {
  APP_ORIGIN: origin, PAIRING_SECRET: randomBytes(32).toString("base64url"),
  MEDIA_ROOT: join(tmpdir(), `storykeeper-auth-${randomUUID()}`),
};
const invalidCode = { error: { code: "INVALID_LINK_CODE", message: "Invalid or expired pairing code." } };
const invalidCredentials = { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } };
const familySessions = { OR: [{ admin: { familyId: familyA } }, { device: { familyId: familyA } }] };
let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  await seedDemo(database, familyA, emailA, password);
  await seedDemo(database, familyB, emailB, password);
  await database.family.update({ where: { id: familyA }, data: { name: "Fixture Family A" } });
  await database.family.update({ where: { id: familyB }, data: { name: "Fixture Family B" } });
});

beforeEach(() => { app = createApp(database, config); });

afterAll(async () => {
  const where = { familyId: { in: familyIds } };
  try {
    await database.$transaction([
      database.linkCode.deleteMany({ where }),
      database.device.deleteMany({ where }),
      database.admin.deleteMany({ where }),
      database.category.deleteMany({ where }),
      database.slideshowSettings.deleteMany({ where }),
      database.family.deleteMany({ where: { id: { in: familyIds } } }),
    ]);
  } finally {
    await database.$disconnect();
  }
});

function cookieParts(response: Response) {
  const headers: unknown = response.headers["set-cookie"];
  if (!Array.isArray(headers) || headers.length !== 1 || typeof headers[0] !== "string") {
    throw new Error("Expected a single session cookie.");
  }
  const [cookie, ...attributes] = headers[0].split("; ");
  return { cookie, attributes };
}

function tokenHash(cookie: string) {
  return createHash("sha256").update(cookie.slice("sk_session=".length)).digest("hex");
}

function codeHash(code: string) {
  return createHmac("sha256", Buffer.from(config.PAIRING_SECRET, "base64url")).update(code).digest("hex");
}

async function lockLinkCode(transaction: Prisma.TransactionClient, hash: string) {
  const [locked] = await transaction.$queryRaw<{ pid: number }[]>`
    SELECT pg_backend_pid() AS pid FROM link_codes WHERE code_hash = ${hash}::char(64) FOR UPDATE
  `;
  return locked.pid;
}

async function waitForLockWaiters(lockerPid: number, count: number) {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const [waiting] = await database.$queryRaw<{ count: number }[]>`
      WITH RECURSIVE blocked(pid) AS (
        SELECT ${lockerPid}::integer
        UNION
        SELECT activity.pid FROM pg_stat_activity AS activity
        JOIN blocked ON blocked.pid = ANY(pg_blocking_pids(activity.pid))
        WHERE activity.datname = current_database() AND activity.wait_event_type = 'Lock'
      )
      SELECT (count(*) - 1)::integer AS count FROM blocked
    `;
    if (waiting.count === count) return;
    await delay(20);
  }
  throw new Error(`Expected ${count} requests to wait on the fixture database row.`);
}

async function admin(email = emailA) {
  const agent = request.agent(app);
  const response = await agent.post("/api/auth/login").set("Origin", origin).send({ email, password }).expect(200);
  return { agent, response, cookie: cookieParts(response).cookie };
}

async function issueCode(agent: Awaited<ReturnType<typeof admin>>["agent"]) {
  const { body } = await agent.post("/api/auth/link-codes").set("Origin", origin).expect(201);
  const code: unknown = body.data.code;
  if (typeof code !== "string" || !/^\d{8}$/.test(code)) throw new Error("Invalid pairing code format.");
  return { code, expiresAt: new Date(body.data.expiresAt) };
}

async function tablet(code: string, name?: string) {
  const agent = request.agent(app);
  const response = await agent.post("/api/auth/pair").set("Origin", origin).send({ code, name }).expect(201);
  const id: string = response.body.data.id;
  return { agent, response, id, cookie: cookieParts(response).cookie };
}

describe("admin sessions", () => {
  it("normalizes email, verifies the seed hash and keeps the session in a cookie and database", async () => {
    const start = Date.now();
    const { cookie, response, agent } = await admin(` ${emailA.toUpperCase()} `);
    const end = Date.now();
    const record = await database.admin.findUniqueOrThrow({ where: { email: emailA }, select: { id: true } });
    const expected = { data: {
      role: "ADMIN", id: record.id, familyId: familyA, familyName: "Fixture Family A", displayName: emailA,
    } };
    expect(response.body).toEqual(expected);
    expect(response.get("Cache-Control")).toBe("no-store");
    expect(/^sk_session=[A-Za-z0-9_-]{43}$/.test(cookie)).toBe(true);
    const { attributes } = cookieParts(response);
    expect(attributes).toEqual(expect.arrayContaining(["HttpOnly", "SameSite=Lax", "Path=/api"]));
    expect(attributes.some((item) => /^(Secure|Domain=)/.test(item))).toBe(false);

    const session = await database.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(cookie) } });
    expect(session.adminId).toBe(record.id);
    expect(session.deviceId).toBeNull();
    expect(session.expiresAt.getTime()).toBeGreaterThanOrEqual(start + 8 * 60 * 60_000);
    expect(session.expiresAt.getTime()).toBeLessThanOrEqual(end + 8 * 60 * 60_000);
    expect(new Date(attributes.find((item) => item.startsWith("Expires="))?.slice(8) ?? "").getTime())
      .toBe(Math.floor(session.expiresAt.getTime() / 1000) * 1000);
    await agent.get("/api/auth/me").expect("Cache-Control", "no-store").expect(200, expected);
  });

  it("gives the same invalid credentials response for a wrong password and an unknown email", async () => {
    const { agent } = await admin();
    for (const email of [emailA, "absent@storykeeper.example"]) {
      const { headers } = await agent.post("/api/auth/login").set("Origin", origin)
        .send({ email, password: randomBytes(24).toString("base64url") }).expect(401, invalidCredentials);
      expect(Boolean(headers["set-cookie"])).toBe(false);
    }
    await agent.get("/api/auth/me").expect(200);
  });

  it("rejects missing, invalid, fabricated and expired sessions", async () => {
    const { agent, cookie } = await admin();
    const entity = request(app);
    await entity.get("/api/auth/me").expect(401);
    await entity.get("/api/auth/me").set("Cookie", "sk_session=bad").expect(401);
    await entity.get("/api/auth/me").set("Cookie", `sk_session=${randomBytes(32).toString("base64url")}`).expect(401);
    await database.session.update({ where: { tokenHash: tokenHash(cookie) }, data: { expiresAt: new Date(0) } });
    await agent.get("/api/auth/me").expect(401);
    await agent.post("/api/auth/logout").set("Origin", origin).expect(401);
  });

  it("rotates sessions at login and logs out only the current session", async () => {
    const first = await admin();
    const other = await admin();
    const updated = await first.agent.post("/api/auth/login").set("Origin", origin).send({ email: emailA, password }).expect(200);
    const { cookie } = cookieParts(updated);
    expect(cookie === first.cookie).toBe(false);
    await request(app).get("/api/auth/me").set("Cookie", first.cookie).expect(401);
    await first.agent.get("/api/auth/me").expect(200);
    const logout = await first.agent.post("/api/auth/logout").set("Origin", origin).expect(204);
    const cleared = cookieParts(logout);
    expect(cleared.cookie).toBe("sk_session=");
    expect(cleared.attributes).toEqual(expect.arrayContaining(["HttpOnly", "Path=/api", "SameSite=Lax"]));
    await first.agent.get("/api/auth/me").expect(401);
    await request(app).get("/api/auth/me").set("Cookie", cookie).expect(401);
    await other.agent.get("/api/auth/me").expect(200);
  });

  it("allows only one replacement when login and pairing contend for the same existing session", async () => {
    const previous = await admin();
    const { code } = await issueCode(previous.agent);
    const previousHash = tokenHash(previous.cookie);
    const countBefore = await database.session.count({ where: familySessions });
    const { responses } = await database.$transaction(async (transaction) => {
      const [locked] = await transaction.$queryRaw<{ pid: number }[]>`
        SELECT pg_backend_pid() AS pid FROM sessions WHERE token_hash = ${previousHash}::char(64) FOR UPDATE
      `;
      const client = request(app);
      const responses = Promise.all([
        client.post("/api/auth/login").set("Origin", origin).set("Cookie", previous.cookie).send({ email: emailA, password }),
        client.post("/api/auth/pair").set("Origin", origin).set("Cookie", previous.cookie).send({ code }),
      ]);
      await waitForLockWaiters(locked.pid, 2);
      return { responses };
    }, { timeout: 10_000 });
    const [loginResult, pairResult] = await responses;
    const loginWon = loginResult.status === 200;
    expect([loginResult.status, pairResult.status]).toEqual(loginWon ? [200, 400] : [401, 201]);
    const winner = loginWon ? loginResult : pairResult;
    const loser = loginWon ? pairResult : loginResult;
    expect(loser.body).toEqual(loginWon ? invalidCode : invalidCredentials);
    expect(Boolean(loser.headers["set-cookie"])).toBe(false);
    await request(app).get("/api/auth/me").set("Cookie", previous.cookie).expect(401);
    await request(app).get("/api/auth/me").set("Cookie", cookieParts(winner).cookie).expect(200, winner.body);
    expect(await database.session.count({ where: familySessions })).toBe(countBefore);
    const linkCode = await database.linkCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } });
    expect(linkCode.usedAt !== null).toBe(!loginWon);
  }, 12_000);

  it("rejects stale well-formed cookies and allows re-pairing after explicit logout clears one", async () => {
    const replaced = await admin();
    await replaced.agent.post("/api/auth/login").set("Origin", origin).send({ email: emailA, password }).expect(200);
    const expired = await admin();
    await database.session.update({ where: { tokenHash: tokenHash(expired.cookie) }, data: { expiresAt: new Date(0) } });
    const absent = `sk_session=${randomBytes(32).toString("base64url")}`;
    const { code } = await issueCode(replaced.agent);
    const name = "Fixture Re-paired Tablet";
    const sessionCount = await database.session.count({ where: familySessions });
    for (const cookie of [replaced.cookie, expired.cookie, absent]) {
      const login = await request(app).post("/api/auth/login").set("Origin", origin).set("Cookie", cookie)
        .send({ email: emailA, password }).expect(401, invalidCredentials);
      const redemption = await request(app).post("/api/auth/pair").set("Origin", origin).set("Cookie", cookie)
        .send({ code, name }).expect(400, invalidCode);
      expect(Boolean(login.headers["set-cookie"] || redemption.headers["set-cookie"])).toBe(false);
    }
    expect(await database.session.count({ where: familySessions })).toBe(sessionCount);
    expect(await database.device.count({ where: { familyId: familyA, name } })).toBe(0);
    expect((await database.linkCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } })).usedAt).toBeNull();

    const logout = await expired.agent.post("/api/auth/logout").set("Origin", origin).expect(401);
    expect(cookieParts(logout).cookie).toBe("sk_session=");
    expect(cookieParts(logout).attributes).toEqual(expect.arrayContaining([
      "Path=/api", "Expires=Thu, 01 Jan 1970 00:00:00 GMT", "HttpOnly", "SameSite=Lax",
    ]));
    await expired.agent.post("/api/auth/pair").set("Origin", origin).send({ code, name }).expect(201);
    await expired.agent.get("/api/auth/me").expect(200);
  });

  it("requires 15 characters for newly seeded admins and preserves an existing short password", async () => {
    const newEmail = `${randomUUID()}@storykeeper.example`;
    const legacyEmail = `${randomUUID()}@storykeeper.example`;
    const validNew = randomBytes(12).toString("hex").slice(0, 15);
    const legacy = validNew.slice(0, 14);
    await expect(seedDemo(database, familyA, newEmail, legacy)).rejects.toBeInstanceOf(DemoPasswordError);
    expect(await database.admin.count({ where: { email: newEmail } })).toBe(0);
    await seedDemo(database, familyA, newEmail, validNew);
    const passwordHash = await argon2.hash(legacy, { type: argon2.argon2id });
    await database.admin.create({ data: { familyId: familyA, email: legacyEmail, passwordHash } });
    await seedDemo(database, familyA, legacyEmail, validNew);
    await seedDemo(database, familyA, legacyEmail, legacy);
    for (const [email, password] of [[newEmail, validNew], [legacyEmail, legacy]]) {
      await request(app).post("/api/auth/login").set("Origin", origin).send({ email, password }).expect(200);
    }
  });
});

describe("tablet pairing and permissions", () => {
  it("creates two persistent, independently usable devices and rotates an existing admin session on pairing", async () => {
    const { agent, cookie } = await admin();
    const { code, expiresAt } = await issueCode(agent);
    const issued = await database.linkCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } });
    expect(issued.familyId).toBe(familyA);
    expect(issued.expiresAt).toEqual(expiresAt);
    expect(expiresAt.getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    const secondCode = await issueCode(agent);
    const start = Date.now();
    const first = await tablet(code);
    const end = Date.now();
    expect(first.response.body).toEqual({ data: {
      role: "DEVICE", id: first.id, familyId: familyA, familyName: "Fixture Family A", displayName: "Tablet",
    } });
    const second = await agent.post("/api/auth/pair").set("Origin", origin)
      .send({ code: secondCode.code, name: " Fixture Kitchen Tablet " }).expect(201);
    await request(app).get("/api/auth/me").set("Cookie", cookie).expect(401);
    await agent.get("/api/auth/me").expect(200, second.body);
    await first.agent.get("/api/auth/me").expect(200, first.response.body);
    const restartedApp = createApp(database, config);
    await request(restartedApp).get("/api/auth/me").set("Cookie", cookieParts(second).cookie).expect(200, second.body);
    const session = await database.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(first.cookie) } });
    expect(session.deviceId).toBe(first.id);
    expect(session.expiresAt.getTime()).toBeGreaterThanOrEqual(start + 180 * 24 * 60 * 60_000);
    expect(session.expiresAt.getTime()).toBeLessThanOrEqual(end + 180 * 24 * 60 * 60_000);
    const { attributes } = cookieParts(first.response);
    expect(new Date(attributes.find((item) => item.startsWith("Expires="))?.slice(8) ?? "").getTime())
      .toBe(Math.floor(session.expiresAt.getTime() / 1000) * 1000);
    await agent.post("/api/auth/logout").set("Origin", origin).expect(204);
    await agent.get("/api/auth/me").expect(401);
    await first.agent.get("/api/auth/me").expect(200);
    await database.session.update({ where: { tokenHash: tokenHash(first.cookie) }, data: { expiresAt: new Date(0) } });
    await first.agent.get("/api/auth/me").expect(401);
  });

  it("accepts leading zeroes but rejects expired, unknown and reused codes identically", async () => {
    const { agent } = await admin();
    const issued = await issueCode(agent);
    const leadingZeroCode = `0${randomInt(10_000_000).toString().padStart(7, "0")}`;
    const expired = await database.linkCode.update({ where: { codeHash: codeHash(issued.code) }, data: { expiresAt: new Date(0) } });
    await database.linkCode.create({ data: {
      adminId: expired.adminId, familyId: familyA, codeHash: codeHash(leadingZeroCode), expiresAt: new Date(Date.now() + 60_000),
    } });
    await tablet(leadingZeroCode);
    for (const code of [issued.code, leadingZeroCode, randomInt(100_000_000).toString().padStart(8, "0")]) {
      await request(app).post("/api/auth/pair").set("Origin", origin).send({ code }).expect(400, invalidCode);
    }
  });

  it("rejects malformed Unicode in a device name without consuming the pairing code", async () => {
    const { agent } = await admin();
    const { code } = await issueCode(agent);
    const before = await database.device.count({ where: { familyId: familyA } });
    await request(app).post("/api/auth/pair").set("Origin", origin)
      .send({ code, name: "Fixture \ud800" }).expect(400);
    expect(await database.device.count({ where: { familyId: familyA } })).toBe(before);
    const validName = "😀".repeat(120);
    const paired = await tablet(code, validName);
    expect(paired.response.body.data.displayName).toBe(validName);
  });

  it("allows exactly one concurrent redemption and creates exactly one device and session", async () => {
    const { agent } = await admin();
    const { code } = await issueCode(agent);
    const name = "Fixture Concurrent Tablet";
    const { responses } = await database.$transaction(async (transaction) => {
      const lockerPid = await lockLinkCode(transaction, codeHash(code));
      const responses = Promise.all(Array.from({ length: 2 }, () =>
        request(app).post("/api/auth/pair").set("Origin", origin).send({ code, name })));
      await waitForLockWaiters(lockerPid, 2);
      return { responses };
    }, { timeout: 10_000 });
    const attempts = await responses;
    expect(attempts.map(({ status }) => status).sort()).toEqual([201, 400]);
    expect(attempts.find(({ status }) => status === 400)?.body).toEqual(invalidCode);
    const devices = await database.device.findMany({ where: { familyId: familyA, name }, include: { _count: { select: { sessions: true } } } });
    expect(devices).toHaveLength(1);
    expect(devices[0]._count.sessions).toBe(1);
  }, 12_000);

  it("rejects a code that expires while redemption waits on its database row", async () => {
    const { agent } = await admin();
    const { code } = await issueCode(agent);
    const hash = codeHash(code);
    const name = "Fixture Tablet After Code Expiry";
    const countBefore = await database.session.count({ where: familySessions });
    await database.$executeRaw`
      UPDATE link_codes SET expires_at = clock_timestamp() + interval '2 seconds' WHERE code_hash = ${hash}::char(64)
    `;
    const { response } = await database.$transaction(async (transaction) => {
      const lockerPid = await lockLinkCode(transaction, hash);
      const response = Promise.resolve(request(app).post("/api/auth/pair").set("Origin", origin).send({ code, name }));
      await waitForLockWaiters(lockerPid, 1);
      const [codeState] = await transaction.$queryRaw<{ stillValid: boolean }[]>`
        SELECT clock_timestamp() < expires_at AS "stillValid" FROM link_codes WHERE code_hash = ${hash}::char(64)
      `;
      expect(codeState.stillValid).toBe(true);
      await transaction.$executeRaw`
        SELECT pg_sleep_until(expires_at + interval '10 milliseconds') FROM link_codes WHERE code_hash = ${hash}::char(64)
      `;
      return { response };
    }, { timeout: 10_000 });
    const result = await response;
    expect(result.status).toBe(400);
    expect(result.body).toEqual(invalidCode);
    expect(await database.device.count({ where: { familyId: familyA, name } })).toBe(0);
    expect(await database.session.count({ where: familySessions })).toBe(countBefore);
    expect((await database.linkCode.findUniqueOrThrow({ where: { codeHash: hash } })).usedAt).toBeNull();
  }, 12_000);

  it("rolls back the code claim after a device insert fails and lets the same code be retried", async () => {
    const adminSession = await admin();
    const { code } = await issueCode(adminSession.agent);
    const countBefore = await database.session.count({ where: familySessions });
    const devicesBefore = await database.device.count({ where: { familyId: familyA } });
    // Call the service directly to induce a real database write failure after the code claim.
    await expect(pair(database, config, code, "x".repeat(121), tokenHash(adminSession.cookie)))
      .rejects.toMatchObject({ code: "P2000" });
    expect(await database.session.count({ where: familySessions })).toBe(countBefore);
    expect(await database.device.count({ where: { familyId: familyA } })).toBe(devicesBefore);
    expect((await database.linkCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } })).usedAt).toBeNull();
    await adminSession.agent.get("/api/auth/me").expect(200);
    await adminSession.agent.post("/api/auth/pair").set("Origin", origin).send({ code }).expect(201);
    await request(app).get("/api/auth/me").set("Cookie", adminSession.cookie).expect(401);
  });

  it("denies tablet admin operations and hides the other family's device from list and revoke", async () => {
    const a = await admin();
    const b = await admin(emailB);
    const first = await tablet((await issueCode(a.agent)).code, "Fixture A Tablet");
    const second = await tablet((await issueCode(b.agent)).code, "Fixture B Tablet");
    expect(second.response.body.data.familyId).toBe(familyB);
    await first.agent.post("/api/auth/link-codes").set("Origin", origin).expect(403);
    await first.agent.get("/api/devices").expect(403);
    await first.agent.delete(`/api/devices/${first.id}`).set("Origin", origin).expect(403);
    await request(app).get("/api/devices").expect(401);
    await request(app).delete(`/api/devices/${first.id}`).set("Origin", origin).expect(401);
    const list = await a.agent.get("/api/devices").expect(200);
    expect(list.body.data).toEqual(expect.arrayContaining([{ id: first.id, name: "Fixture A Tablet", createdAt: expect.any(String), revokedAt: null }]));
    expect(list.body.data.some((device: { id: string }) => device.id === second.id)).toBe(false);
    const otherList = await b.agent.get("/api/devices").expect(200);
    expect(otherList.body).toEqual({ data: [{ id: second.id, name: "Fixture B Tablet", createdAt: expect.any(String), revokedAt: null }] });
    const missing = await a.agent.delete(`/api/devices/${randomUUID()}`).set("Origin", origin).expect(404);
    await a.agent.delete(`/api/devices/${second.id}`).set("Origin", origin).expect(404, missing.body);
    await second.agent.get("/api/auth/me").expect(200);
  });

  it("revokes all of a device's sessions idempotently and preserves other devices", async () => {
    const { agent } = await admin();
    const first = await tablet((await issueCode(agent)).code);
    const second = await tablet((await issueCode(agent)).code);
    const extraCookie = `sk_session=${randomBytes(32).toString("base64url")}`;
    await database.session.create({ data: {
      deviceId: first.id, tokenHash: tokenHash(extraCookie), expiresAt: new Date(Date.now() + 60_000),
    } });
    await request(app).get("/api/auth/me").set("Cookie", extraCookie).expect(200);
    await Promise.all(Array.from({ length: 2 }, () => agent.delete(`/api/devices/${first.id}`).set("Origin", origin).expect(204)));
    await first.agent.get("/api/auth/me").expect(401);
    await request(app).get("/api/auth/me").set("Cookie", extraCookie).expect(401);
    await request(app).get("/api/devices").set("Cookie", first.cookie).expect(401);
    await request(app).post("/api/auth/logout").set("Origin", origin).set("Cookie", first.cookie).expect(401);
    expect(await database.session.count({ where: { deviceId: first.id } })).toBe(0);
    await second.agent.get("/api/auth/me").expect(200);
    const revoked = await database.device.findUniqueOrThrow({ where: { id: first.id } });
    await agent.delete(`/api/devices/${first.id}`).set("Origin", origin).expect(204);
    const { body } = await agent.get("/api/devices").expect(200);
    expect(body.data).toEqual(expect.arrayContaining([{
      id: first.id, name: "Tablet", createdAt: revoked.createdAt.toISOString(), revokedAt: revoked.revokedAt?.toISOString(),
    }]));

    await database.device.update({ where: { id: second.id }, data: { revokedAt: new Date() } });
    await second.agent.get("/api/auth/me").expect(401);
  });
});

describe("optional demo pairing", () => {
  const demoCode = randomInt(10_000_000).toString().padStart(8, "0");
  const environment = { ...config, DATABASE_URL: testUrl.data, NODE_ENV: "test" };
  const demoEnvironment = { ...environment, DEMO_PAIRING_CODE: demoCode, DEMO_FAMILY_ID: familyB };

  it("pairs separate tablets with the same code and grants only read access to the demo family", async () => {
    const demoConfig = readConfig(demoEnvironment);
    await validateDemoPairing(database, demoConfig);
    app = createApp(database, demoConfig);
    const [first, second] = await Promise.all([tablet(demoCode, "Presentation One"), tablet(demoCode, "Presentation Two")]);
    expect(first.id).not.toBe(second.id);
    expect(first.cookie).not.toBe(second.cookie);
    const categories = await database.category.findMany({ where: { familyId: familyB }, select: { id: true, name: true } });
    const privateCategory = await database.category.findFirstOrThrow({ where: { familyId: familyA } });

    for (const device of [first, second]) {
      expect(device.response.body).toEqual({ data: {
        role: "DEVICE", id: device.id, familyId: familyB, familyName: "Fixture Family B", displayName: expect.any(String),
      } });
      expect(cookieParts(device.response).attributes).toEqual(expect.arrayContaining(["HttpOnly", "SameSite=Lax", "Path=/api"]));
      expect(await database.session.findUniqueOrThrow({ where: { tokenHash: tokenHash(device.cookie) } }))
        .toMatchObject({ deviceId: device.id, adminId: null });
      await device.agent.get("/api/auth/me").expect(200, device.response.body);
      const { body } = await device.agent.get("/api/categories").expect(200);
      expect(body.data).toHaveLength(categories.length);
      expect(body.data).toEqual(expect.arrayContaining(categories.map((category) => expect.objectContaining(category))));
      await device.agent.get(`/api/categories/${privateCategory.id}`).expect(404);
      await device.agent.post("/api/categories").set("Origin", origin).send({ name: "Forbidden fixture" }).expect(403);
      await device.agent.get("/api/devices").expect(403);
    }
    expect(await database.device.count({ where: { id: { in: [first.id, second.id] }, familyId: familyB } })).toBe(2);
    const demoAdmin = await admin(emailB);
    await demoAdmin.agent.delete(`/api/devices/${first.id}`).set("Origin", origin).expect(204);
    await first.agent.get("/api/auth/me").expect(401);
    await second.agent.get("/api/auth/me").expect(200);

    const devicesBefore = await database.device.count({ where: { familyId: familyB } });
    await first.agent.post("/api/auth/pair").set("Origin", origin).send({ code: demoCode }).expect(400, invalidCode);
    expect(await database.device.count({ where: { familyId: familyB } })).toBe(devicesBefore);
    await first.agent.post("/api/auth/logout").set("Origin", origin).expect(401);
    await first.agent.post("/api/auth/pair").set("Origin", origin).send({ code: demoCode }).expect(201);
  });

  it("rejects demo pairing by default and with both settings left blank", async () => {
    for (const settings of [environment, { ...environment, DEMO_PAIRING_CODE: "", DEMO_FAMILY_ID: "" }]) {
      const disabledConfig = readConfig(settings);
      expect(disabledConfig.demoPairing).toBeUndefined();
      await request(createApp(database, disabledConfig)).post("/api/auth/pair").set("Origin", origin)
        .send({ code: demoCode }).expect(400, invalidCode);
    }
  });

  it("rejects incomplete or malformed settings without revealing their values", () => {
    const badCode = `${demoCode}\n`;
    for (const [settings, key] of [
      [{ DEMO_PAIRING_CODE: demoCode }, "DEMO_FAMILY_ID"],
      [{ DEMO_FAMILY_ID: familyB }, "DEMO_PAIRING_CODE"],
      [{ DEMO_PAIRING_CODE: badCode, DEMO_FAMILY_ID: familyB }, "DEMO_PAIRING_CODE"],
      [{ DEMO_PAIRING_CODE: demoCode, DEMO_FAMILY_ID: "fixture-invalid-uuid" }, "DEMO_FAMILY_ID"],
    ] as const) {
      expect(() => readConfig({ ...environment, ...settings }))
        .toThrow(new Error(`Missing or invalid backend configuration (${key}).`));
    }
  });

  it("rejects configuration for a family that does not exist", async () => {
    const missingFamily = readConfig({ ...demoEnvironment, DEMO_FAMILY_ID: randomUUID() });
    await expect(validateDemoPairing(database, missingFamily)).rejects
      .toThrow(new Error("DEMO_FAMILY_ID does not identify an existing family."));
    await request(createApp(database, missingFamily)).post("/api/auth/pair").set("Origin", origin)
      .send({ code: demoCode }).expect(400, invalidCode);
  });

  it("rejects a collision with an existing regular code without claiming it", async () => {
    const regularAdmin = await admin();
    const { code } = await issueCode(regularAdmin.agent);
    const collision = readConfig({ ...demoEnvironment, DEMO_PAIRING_CODE: code });
    await expect(validateDemoPairing(database, collision)).rejects
      .toThrow(new Error("DEMO_PAIRING_CODE conflicts with an unexpired regular pairing code."));
    await request(createApp(database, collision)).post("/api/auth/pair").set("Origin", origin)
      .send({ code }).expect(400, invalidCode);
    expect((await database.linkCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } })).usedAt).toBeNull();
  });

  it("skips the demo code when generating a regular code and permits one regular redemption", async () => {
    app = createApp(database, readConfig(demoEnvironment));
    const regularAdmin = await admin();
    const randomCode = vi.mocked(randomInt).mockImplementationOnce(() => Number(demoCode));
    let code: string;
    try {
      randomCode.mockClear();
      ({ code } = await issueCode(regularAdmin.agent));
      expect(randomCode.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(code).not.toBe(demoCode);
    } finally {
      randomCode.mockReset();
    }
    const device = await tablet(code);
    expect(device.response.body.data.familyId).toBe(familyA);
    await request(app).post("/api/auth/pair").set("Origin", origin).send({ code }).expect(400, invalidCode);
    expect((await tablet(demoCode)).response.body.data.familyId).toBe(familyB);
  });
});

describe("HTTP security", () => {
  it("checks exact Origin on every unsafe route before processing credentials", async () => {
    const client = request(app);
    for (const path of ["login", "pair", "link-codes", "logout"]) {
      await client.post(`/api/auth/${path}`).expect(403);
      await client.post(`/api/auth/${path}`).set("Origin", "null").expect(403);
      await client.post(`/api/auth/${path}`).set("Origin", `${origin}/`).set("X-Forwarded-Host", "localhost:3000").expect(403);
    }
    await client.delete(`/api/devices/${randomUUID()}`).set("Origin", "http://foreign.example").expect(403);
  });

  it("leaves credentials, sessions, pairing codes and devices unchanged on foreign-Origin requests", async () => {
    const caretaker = await admin();
    const device = await tablet((await issueCode(caretaker.agent)).code);
    const { code } = await issueCode(caretaker.agent);
    const readState = () => Promise.all([
      database.session.count({ where: familySessions }),
      database.device.count({ where: { familyId: familyA } }),
      database.linkCode.count({ where: { familyId: familyA } }),
    ]);
    const before = await readState();
    const client = request(app);
    const foreign = "http://foreign.example";
    const forbidden = { error: { code: "FORBIDDEN_ORIGIN", message: "Request origin is forbidden." } };
    const responses = await Promise.all([
      client.post("/api/auth/login").set("Origin", foreign).set("Cookie", caretaker.cookie).send({ email: emailA, password }),
      client.post("/api/auth/pair").set("Origin", foreign).set("Cookie", caretaker.cookie).send({ code }),
      client.post("/api/auth/link-codes").set("Origin", foreign).set("Cookie", caretaker.cookie),
      client.post("/api/auth/logout").set("Origin", foreign).set("Cookie", caretaker.cookie),
      client.delete(`/api/devices/${device.id}`).set("Origin", foreign).set("Cookie", caretaker.cookie),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(403);
      expect(response.body).toEqual(forbidden);
      expect(Boolean(response.headers["set-cookie"])).toBe(false);
    }
    expect(await readState()).toEqual(before);
    expect((await database.device.findUniqueOrThrow({ where: { id: device.id } })).revokedAt).toBeNull();
    expect((await database.linkCode.findUniqueOrThrow({ where: { codeHash: codeHash(code) } })).usedAt).toBeNull();
    await caretaker.agent.get("/api/auth/me").expect(200);
    await device.agent.get("/api/auth/me").expect(200);
    await tablet(code);
  });

  it("uses Secure cookies for configured HTTPS without trusting forwarded protocol or host", async () => {
    const httpsOrigin = "https://storykeeper.example";
    const httpsApp = createApp(database, { ...config, APP_ORIGIN: httpsOrigin });
    const client = request(httpsApp);
    const login = await client.post("/api/auth/login").set("Origin", httpsOrigin)
      .set("X-Forwarded-Proto", "http").set("X-Forwarded-Host", "other.example").send({ email: emailA, password }).expect(200);
    expect(cookieParts(login).attributes).toContain("Secure");
    const logout = await client.post("/api/auth/logout").set("Origin", httpsOrigin).set("Cookie", cookieParts(login).cookie).expect(204);
    expect(cookieParts(logout).attributes).toContain("Secure");

    const http = await request(app).post("/api/auth/login").set("Origin", origin)
      .set("X-Forwarded-Proto", "https").send({ email: emailA, password }).expect(200);
    expect(cookieParts(http).attributes).not.toContain("Secure");
    expect(() => readConfig({ ...config, APP_ORIGIN: "http://storykeeper.example", NODE_ENV: "production", DATABASE_URL: testUrl.data,
      MEDIA_ROOT: "./media-data" })).toThrow("(APP_ORIGIN)");
  });

  it("rejects unknown fields, malformed JSON, invalid names and excessive bodies", async () => {
    const client = request(app);
    const invalid = { error: { code: "INVALID_INPUT", message: "Invalid request." } };
    await client.post("/api/auth/login").set("Origin", origin).send({ email: emailA, password, familyId: familyB }).expect(400, invalid);
    await client.post("/api/auth/login").set("Origin", origin).type("json").send("{").expect(400, invalid);
    await client.post("/api/auth/login").set("Origin", origin).send({ email: emailA, password: " ".repeat(65_536) }).expect(400, invalid);
    for (const body of [{ code: 12345678 }, { code: "00000000", name: " " }, { code: "00000000", familyId: familyB }]) {
      await client.post("/api/auth/pair").set("Origin", origin).send(body).expect(400, invalid);
    }
    const { agent } = await admin();
    await agent.post("/api/auth/link-codes").set("Origin", origin).send({ familyId: familyB }).expect(400, invalid);
    await agent.delete("/api/devices/bad-id").set("Origin", origin).expect(400, invalid);
  });

  it("limits login and pairing by connection address despite varying forwarded headers", async () => {
    const client = request(app);
    for (const path of ["login", "pair"]) {
      for (let attempt = 1; attempt <= 11; attempt++) {
        await client.post(`/api/auth/${path}`).set("Origin", origin)
          .set("X-Forwarded-For", `192.0.2.${attempt}`).set("X-Real-IP", `192.0.2.${attempt}`)
          .set("Forwarded", `for=192.0.2.${attempt}`).send({}).expect(attempt <= 10 ? 400 : 429);
      }
    }
  });

  it("limits pairing globally across client addresses", async () => {
    // Simulate distinct clients through a trusted loopback proxy only for this test.
    app.set("trust proxy", "loopback");
    const client = request(app);
    for (let address = 1; address <= 10; address++) {
      for (let attempt = 0; attempt < 10; attempt++) {
        await client.post("/api/auth/pair").set("Origin", origin).set("X-Forwarded-For", `192.0.2.${address}`).send({}).expect(400);
      }
    }
    await client.post("/api/auth/pair").set("Origin", origin).set("X-Forwarded-For", "192.0.2.11").send({}).expect(429);
  });

  it("limits creation by admin account and leaves a second family's quota available", async () => {
    const { agent } = await admin();
    for (let count = 0; count < 10; count++) await issueCode(agent);
    const sameAdmin = await admin();
    await sameAdmin.agent.post("/api/auth/link-codes").set("Origin", origin).expect(429);
    const other = await admin(emailB);
    await issueCode(other.agent);
  });
});
