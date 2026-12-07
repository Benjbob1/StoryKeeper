import { Router } from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { parseJson, requireEmptyBody, textField } from "../../middleware/input.ts";
import { authenticated, requireAdmin } from "../../middleware/session.ts";
import { coverUpload, requireUpload, withMediaUpload } from "../../storage/image-upload.ts";
import type { LocalStorage } from "../../storage/local.ts";
import { sendAudio, sendImage } from "../../storage/media-response.ts";
import { maxAudioBytes, validateMp3 } from "../../storage/mp3.ts";
import { createSong, deleteCover, deleteSong, getCoverKeys, getSong, listSongs, openSongMedia,
  replaceCover, updateSong } from "./service.ts";

const title = textField(200, true);
const artist = textField(200);
const createFields = z.strictObject({ title, artist: artist.optional() });
const patchFields = z.strictObject({
  title: title.optional(), artist: artist.nullable().optional(),
}).refine((fields) => Object.keys(fields).length > 0);
const audioUpload = { name: "audio", maxBytes: maxAudioBytes };

export function musicRoutes(database: PrismaClient, storage: LocalStorage, requireSession: RequestHandler) {
  const router = Router();
  router.use(requireSession);

  router.get("/", async (request, response) => {
    response.json({ data: await listSongs(database, authenticated(request).identity.familyId) });
  });

  router.get("/:id", async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    response.json({ data: await getSong(database, authenticated(request).identity.familyId, id) });
  });

  router.post("/", requireAdmin, async (request, response) => {
    const familyId = authenticated(request).identity.familyId;
    const data = await withMediaUpload(request, response, storage, [audioUpload, coverUpload], 2,
      async (files, transform, signal) => {
        const metadata = createFields.parse(request.body);
        const audio = requireUpload(files, "audio");
        const cover = files.cover?.[0];
        await validateMp3(audio.path, signal);
        const images = cover && await transform(cover.path);
        return createSong(database, storage, familyId, metadata, audio.path, images, signal);
      });
    response.status(201).json({ data });
  });

  router.patch("/:id", requireAdmin, parseJson, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    const metadata = patchFields.parse(request.body);
    response.json({ data: await updateSong(database, authenticated(request).identity.familyId, id, metadata) });
  });

  router.delete("/:id", requireAdmin, requireEmptyBody, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    await deleteSong(database, storage, authenticated(request).identity.familyId, id);
    response.status(204).end();
  });

  router.put("/:id/cover", requireAdmin, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    const familyId = authenticated(request).identity.familyId;
    const previous = await getCoverKeys(database, familyId, id);
    const data = await withMediaUpload(request, response, storage, [coverUpload], 0, async (files, transform, signal) => {
      const images = await transform(requireUpload(files, "cover").path);
      return replaceCover(database, storage, familyId, id, previous, images, signal);
    });
    response.json({ data });
  });

  router.delete("/:id/cover", requireAdmin, requireEmptyBody, async (request, response) => {
    const id = z.uuid().parse(request.params.id);
    await deleteCover(database, storage, authenticated(request).identity.familyId, id);
    response.status(204).end();
  });

  for (const variant of ["cover", "thumbnail", "audio"] as const) {
    router.get(`/:id/${variant}`, async (request, response) => {
      const id = z.uuid().parse(request.params.id);
      const media = await openSongMedia(database, storage, authenticated(request).identity.familyId, id, variant);
      await (variant === "audio" ? sendAudio(request, response, media) : sendImage(request, response, media));
    });
  }
  return router;
}
