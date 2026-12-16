import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import * as argon2 from "argon2";
import type { readConfig } from "../../config.ts";
import type { Prisma, PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";
import { adminIdentityFields, deviceIdentityFields, hashToken, identity } from "../../middleware/session.ts";

const minute = 60_000;
const adminLifetime = 8 * 60 * minute;
const deviceLifetime = 180 * 24 * 60 * minute;
export const linkCodeLifetime = 10 * minute;

type PairingConfig = Pick<ReturnType<typeof readConfig>, "PAIRING_SECRET" | "demoPairing">;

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

async function demoPairingError(database: Prisma.TransactionClient, familyId: string, codeHash: string) {
  const family = await database.family.findUnique({ where: { id: familyId }, select: { id: true } });
  if (!family) return "DEMO_FAMILY_ID does not identify an existing family.";

  const [collision] = await database.$queryRaw<{ id: string }[]>`
    SELECT id FROM link_codes WHERE code_hash = ${codeHash}::char(64) AND expires_at > clock_timestamp()
  `;
  if (collision) return "DEMO_PAIRING_CODE conflicts with an unexpired regular pairing code.";
}

export async function validateDemoPairing(database: PrismaClient, { PAIRING_SECRET, demoPairing }: PairingConfig) {
  if (!demoPairing) return;
  const error = await demoPairingError(database, demoPairing.familyId, hashCode(PAIRING_SECRET, demoPairing.code))
    .catch(() => "Could not validate demo pairing configuration.");
  if (error) throw new Error(error);
}

export async function createLinkCode(
  database: PrismaClient, { PAIRING_SECRET, demoPairing }: PairingConfig, adminId: string, familyId: string,
) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = randomInt(100_000_000).toString().padStart(8, "0");
    if (code === demoPairing?.code) continue;
    const expiresAt = new Date(Date.now() + linkCodeLifetime);
    const { count } = await database.linkCode.createMany({
      data: { adminId, familyId, codeHash: hashCode(PAIRING_SECRET, code), expiresAt },
      skipDuplicates: true,
    });
    if (count === 1) return { code, expiresAt };
  }
  throw new Error("Could not allocate a pairing code.");
}

async function claimLinkCode(transaction: Prisma.TransactionClient, codeHash: string) {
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
  return claimed.familyId;
}

export async function pair(
  database: PrismaClient, { PAIRING_SECRET, demoPairing }: PairingConfig,
  code: string, name: string, previousTokenHash?: string,
) {
  const codeHash = hashCode(PAIRING_SECRET, code);
  const matchesDemo = demoPairing && timingSafeEqual(
    Buffer.from(codeHash, "hex"), Buffer.from(hashCode(PAIRING_SECRET, demoPairing.code), "hex"),
  );
  return database.$transaction(async (transaction) => {
    const familyId = matchesDemo ? demoPairing.familyId : await claimLinkCode(transaction, codeHash);
    // Recheck in case a regular code was issued by a previous instance during startup.
    if (matchesDemo && await demoPairingError(transaction, familyId, codeHash)) throw invalidLinkCode();

    const device = await transaction.device.create({
      data: { familyId, name },
      select: deviceIdentityFields,
    });
    const session = await rotateSession(transaction, { deviceId: device.id }, previousTokenHash);
    if (!session) throw invalidLinkCode();
    return { identity: identity("DEVICE", device, device.name), session };
  }, { isolationLevel: "ReadCommitted" });
}
