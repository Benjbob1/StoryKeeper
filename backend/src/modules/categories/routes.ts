import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { parseJson, requireEmptyBody, textField } from "../../middleware/input.ts";
import { authenticated, requireAdmin } from "../../middleware/session.ts";
import { createCategory, deleteCategory, getCategory, listCategories, renameCategory } from "./service.ts";

const categoryBody = z.strictObject({ name: textField(80, true) });

export function categoryRoutes(database: PrismaClient, requireSession: RequestHandler) {
  const router = Router();
  router.use(requireSession);

  router.get("/", async (request, response) => {
    response.json({ data: await listCategories(database, authenticated(request).identity.familyId) });
  });

  router.get("/:id", async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    response.json({ data: await getCategory(database, authenticated(request).identity.familyId, id) });
  });

  router.post("/", requireAdmin, parseJson, async (request, response) => {
    const { name } = categoryBody.parse(request.body);
    const data = await createCategory(database, authenticated(request).identity.familyId, name);
    response.status(201).json({ data });
  });

  router.patch("/:id", requireAdmin, parseJson, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    const { name } = categoryBody.parse(request.body);
    response.json({ data: await renameCategory(database, authenticated(request).identity.familyId, id, name) });
  });

  router.delete("/:id", requireAdmin, requireEmptyBody, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    await deleteCategory(database, authenticated(request).identity.familyId, id);
    response.status(204).end();
  });
  return router;
}
