import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { requireEmptyBody } from "../../middleware/input.ts";
import { authenticated, requireAdmin } from "../../middleware/session.ts";
import { listDevices, revokeDevice } from "./service.ts";

export function deviceRoutes(database: PrismaClient, requireSession: RequestHandler) {
  const router = Router();
  router.use(requireSession, requireAdmin);

  router.get("/", async (request, response) => {
    const devices = await listDevices(database, authenticated(request).identity.familyId);
    response.json({ data: devices });
  });

  router.delete("/:id", requireEmptyBody, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    await revokeDevice(database, authenticated(request).identity.familyId, id);
    response.status(204).end();
  });
  return router;
}
