import { pipeline } from "node:stream/promises";
import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { parseJson, requireEmptyBody, textField } from "../../middleware/input.ts";
import { authenticated, requireAdmin } from "../../middleware/session.ts";
import { withPhotoUpload } from "../../storage/image-upload.ts";
import type { LocalStorage } from "../../storage/local.ts";
import { getCategory } from "../categories/service.ts";
import { createPhoto, deletePhoto, getPhoto, listPhotos, openPhotoMedia, titleFromFilename, updatePhoto } from "./service.ts";

const title = textField(200, true);
const description = textField(2000);
const memoryDate = z.iso.date().refine((value) => !value.startsWith("0000"))
  .transform((value) => new Date(`${value}T00:00:00.000Z`));
const categoryId = z.uuid();

const uploadFields = z.strictObject({
  title: title.optional(),
  description: description.optional(),
  memoryDate: memoryDate.optional(),
  categoryId: categoryId.optional(),
});
const patchFields = z.strictObject({
  title: title.optional(),
  description: description.nullable().optional(),
  memoryDate: memoryDate.nullable().optional(),
  categoryId: categoryId.nullable().optional(),
}).refine((fields) => Object.keys(fields).length > 0);
const listQuery = z.strictObject({ categoryId: categoryId.optional() });

export function photoRoutes(database: PrismaClient, storage: LocalStorage, requireSession: RequestHandler) {
  const router = Router();
  router.use(requireSession);

  router.get("/", async (request, response) => {
    const { categoryId } = listQuery.parse(request.query);
    response.json({ data: await listPhotos(database, authenticated(request).identity.familyId, categoryId) });
  });

  router.get("/:id", async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    response.json({ data: await getPhoto(database, authenticated(request).identity.familyId, id) });
  });

  router.post("/", requireAdmin, async (request, response) => {
    const actor = authenticated(request).identity;
    const data = await withPhotoUpload(request, response, storage, async (file, transformImage, signal) => {
      const fields = uploadFields.parse(request.body);
      if (fields.categoryId) await getCategory(database, actor.familyId, fields.categoryId);
      signal.throwIfAborted();
      const images = await transformImage();
      const metadata = { ...fields, title: fields.title ?? titleFromFilename(file.originalname) };
      return createPhoto(database, storage, actor, metadata, images, signal);
    });
    response.status(201).json({ data });
  });

  router.patch("/:id", requireAdmin, parseJson, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    const fields = patchFields.parse(request.body);
    const data = await updatePhoto(database, authenticated(request).identity.familyId, id, fields);
    response.json({ data });
  });

  router.delete("/:id", requireAdmin, requireEmptyBody, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    await deletePhoto(database, storage, authenticated(request).identity.familyId, id);
    response.status(204).end();
  });

  for (const variant of ["image", "thumbnail"] as const) {
    router.get(`/:id/${variant}`, async (request, response) => {
      const id = z.uuid().parse(request.params.id);
      const { file, size } = await openPhotoMedia(database, storage, authenticated(request).identity.familyId, id, variant);
      response.set({
        "Content-Type": "image/webp", "Content-Length": String(size), "X-Content-Type-Options": "nosniff",
      });
      if (request.method === "HEAD") {
        await file.close();
        response.end();
        return;
      }
      await pipeline(file.createReadStream(), response);
    });
  }
  return router;
}
