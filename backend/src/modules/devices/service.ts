import type { PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";

export function listDevices(database: PrismaClient, familyId: string) {
  return database.device.findMany({
    where: { familyId },
    select: { id: true, name: true, createdAt: true, revokedAt: true },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
  });
}

export async function revokeDevice(database: PrismaClient, familyId: string, id: string) {
  await database.$transaction(async (transaction) => {
    const { count } = await transaction.device.updateMany({
      where: { id, familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0 && !await transaction.device.findUnique({ where: { id, familyId }, select: { id: true } })) {
      throw new HttpError(404, "NOT_FOUND", "Device not found.");
    }
    await transaction.session.deleteMany({ where: { deviceId: id, device: { familyId } } });
  });
}
