import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { parseJson, requireEmptyBody, textField } from "../../middleware/input.ts";
import { authenticated, requireAdmin } from "../../middleware/session.ts";
import { imageUpload, requireUpload, withMediaUpload } from "../../storage/image-upload.ts";
import type { LocalStorage } from "../../storage/local.ts";
import { sendImage } from "../../storage/media-response.ts";
import { createMember, deleteMember, getMember, getMemberMediaKeys, listMembers, openMemberMedia,
  replacePortrait, updateMember } from "./service.ts";

const memberName = textField(120, true);
const description = textField(2000);
const createFields = z.strictObject({
  name: memberName, relationship: memberName, description: description.optional(),
});
const patchFields = z.strictObject({
  name: memberName.optional(), relationship: memberName.optional(), description: description.nullable().optional(),
}).refine((fields) => Object.keys(fields).length > 0);

export function familyRoutes(database: PrismaClient, storage: LocalStorage, requireSession: RequestHandler) {
  const router = Router();
  router.use(requireSession);

  router.get("/", async (request, response) => {
    response.json({ data: await listMembers(database, authenticated(request).identity.familyId) });
  });

  router.get("/:id", async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    response.json({ data: await getMember(database, authenticated(request).identity.familyId, id) });
  });

  router.post("/", requireAdmin, async (request, response) => {
    const familyId = authenticated(request).identity.familyId;
    const data = await withMediaUpload(request, response, storage, [imageUpload], 3, async (files, transform, signal) => {
      const metadata = createFields.parse(request.body);
      const images = await transform(requireUpload(files, "image").path);
      return createMember(database, storage, familyId, metadata, images, signal);
    });
    response.status(201).json({ data });
  });

  router.patch("/:id", requireAdmin, parseJson, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    const metadata = patchFields.parse(request.body);
    response.json({ data: await updateMember(database, authenticated(request).identity.familyId, id, metadata) });
  });

  router.delete("/:id", requireAdmin, requireEmptyBody, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    await deleteMember(database, storage, authenticated(request).identity.familyId, id);
    response.status(204).end();
  });

  router.put("/:id/image", requireAdmin, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    const familyId = authenticated(request).identity.familyId;
    const previous = await getMemberMediaKeys(database, familyId, id);
    const data = await withMediaUpload(request, response, storage, [imageUpload], 0, async (files, transform, signal) => {
      const images = await transform(requireUpload(files, "image").path);
      return replacePortrait(database, storage, familyId, id, previous, images, signal);
    });
    response.json({ data });
  });

  for (const variant of ["image", "thumbnail"] as const) {
    router.get(`/:id/${variant}`, async (request, response) => {
      const id = z.uuid().parse(request.params.id);
      const media = await openMemberMedia(database, storage, authenticated(request).identity.familyId, id, variant);
      await sendImage(request, response, media);
    });
  }
  return router;
}
