import { createHmac, randomBytes, randomInt } from "node:crypto";
import * as argon2 from "argon2";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";
import { adminIdentityFields, deviceIdentityFields, hashToken, identity } from "../../middleware/session.ts";

const minute = 60_000;
const adminLifetime = 8 * 60 * minute;
const deviceLifetime = 180 * 24 * 60 * minute;
export const linkCodeLifetime = 10 * minute;

// Match the seed's verification cost for unknown email addresses.
const dummyPasswordHash = await argon2.hash(randomBytes(32), { type: argon2.argon2id });

function invalidCredentials() {
  return new HttpError(401, "INVALID_CREDENTIALS", "Invalid email or password.");
}

function invalidLinkCode() {
  return new HttpError(400, "INVALID_LINK_CODE", "Invalid or expired pairing code.");
}

async function rotateSession(
  database: Prisma.TransactionClient,
  actor: { adminId: string } | { deviceId: string },
  previousTokenHash?: string,
) {
  if (previousTokenHash) {
    const { count } = await database.session.deleteMany({
      where: { tokenHash: previousTokenHash, expiresAt: { gt: new Date() } },
    });
    if (count !== 1) return undefined;
  }
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + ("adminId" in actor ? adminLifetime : deviceLifetime));
  await database.session.create({ data: { ...actor, tokenHash: hashToken(token), expiresAt } });
  return { token, expiresAt };
}

export async function login(
  database: PrismaClient, email: string, password: string, previousTokenHash?: string,
) {
  const credentials = await database.admin.findUnique({
    where: { email }, select: { id: true, passwordHash: true },
  });
  const passwordHash = credentials?.passwordHash.startsWith("$argon2id$") ? credentials.passwordHash : undefined;
  const verified = await argon2.verify(passwordHash ?? dummyPasswordHash, password).catch(() => false);
  if (!credentials || !passwordHash || !verified) throw invalidCredentials();

  return database.$transaction(async (transaction) => {
    const admin = await transaction.admin.findUnique({
      where: { id: credentials.id, passwordHash }, select: adminIdentityFields,
    });
    if (!admin) throw invalidCredentials();
    const session = await rotateSession(transaction, { adminId: admin.id }, previousTokenHash);
    if (!session) throw invalidCredentials();
    return { identity: identity("ADMIN", admin, admin.email), session };
  }, { isolationLevel: "ReadCommitted" });
}

function hashCode(secret: string, code: string) {
  return createHmac("sha256", Buffer.from(secret, "base64url")).update(code).digest("hex");
}

export async function createLinkCode(database: PrismaClient, secret: string, adminId: string, familyId: string) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomInt(100_000_000).toString().padStart(8, "0");
    const expiresAt = new Date(Date.now() + linkCodeLifetime);
    const { count } = await database.linkCode.createMany({
      data: { adminId, familyId, codeHash: hashCode(secret, code), expiresAt },
      skipDuplicates: true,
    });
    if (count === 1) return { code, expiresAt };
  }
  throw new Error("Could not allocate a pairing code.");
}

export async function pair(
  database: PrismaClient, secret: string, code: string, name: string, previousTokenHash?: string,
) {
  const codeHash = hashCode(secret, code);
  return database.$transaction(async (transaction) => {
    const [locked] = await transaction.$queryRaw<{ id: string }[]>`
      SELECT id FROM link_codes
      WHERE code_hash = ${codeHash}::char(64) AND used_at IS NULL
      FOR UPDATE
    `;
    if (!locked) throw invalidLinkCode();

    // The lock may have taken time. Sample the database clock only after acquiring it.
    const [claimed] = await transaction.$queryRaw<{ familyId: string }[]>`
      UPDATE link_codes
      SET used_at = claim.checked_at
      FROM (SELECT clock_timestamp() AS checked_at) AS claim
      WHERE id = ${locked.id}::uuid AND used_at IS NULL AND expires_at > claim.checked_at
      RETURNING family_id AS "familyId"
    `;
    if (!claimed) throw invalidLinkCode();

    const device = await transaction.device.create({
      data: { familyId: claimed.familyId, name },
      select: deviceIdentityFields,
    });
    const session = await rotateSession(transaction, { deviceId: device.id }, previousTokenHash);
    if (!session) throw invalidLinkCode();
    return { identity: identity("DEVICE", device, device.name), session };
  }, { isolationLevel: "ReadCommitted" });
}
