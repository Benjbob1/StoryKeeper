import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { parseJson } from "../../middleware/input.ts";
import { authenticated, requireAdmin } from "../../middleware/session.ts";
import { getSettings, getSlideshow, updateSettings } from "./service.ts";

const patchFields = z.strictObject({
  displayDuration: z.number().int().min(1).max(60).optional(),
  autoplay: z.boolean().optional(),
  backgroundSongId: z.uuid().nullable().optional(),
}).refine((fields) => Object.keys(fields).length > 0);

export function slideshowRoutes(database: PrismaClient, requireSession: RequestHandler) {
  const router = Router();
  router.use(requireSession);

  router.get("/", async (request, response) => {
    response.json({ data: await getSlideshow(database, authenticated(request).identity.familyId) });
  });

  router.get("/settings", async (request, response) => {
    response.json({ data: await getSettings(database, authenticated(request).identity.familyId) });
  });

  router.patch("/settings", requireAdmin, parseJson, async (request, response) => {
    const data = await updateSettings(database, authenticated(request).identity.familyId, patchFields.parse(request.body));
    response.json({ data });
  });

  return router;
}
