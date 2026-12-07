import { randomUUID } from "node:crypto";
import { win32 } from "node:path";
import { Prisma } from "../../generated/prisma/client.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";
import { removeMedia } from "../../storage/local.ts";
import type { LocalStorage } from "../../storage/local.ts";
import { getCategory, lockCategory } from "../categories/service.ts";

type PhotoMetadata = {
  title?: string;
  description?: string | null;
  memoryDate?: Date | null;
  categoryId?: string | null;
};

const photoFields = {
  id: true, title: true, description: true, memoryDate: true, categoryId: true, createdAt: true, updatedAt: true,
} as const;
type PhotoRow = Prisma.PhotoGetPayload<{ select: typeof photoFields }>;
type Category = { id: string; name: string };

function missingPhoto() {
  return new HttpError(404, "NOT_FOUND", "Photo not found.");
}

function photoDto(photo: PhotoRow, category: Category | null) {
  return {
    ...photo,
    category,
    categoryId: category?.id ?? null,
    memoryDate: photo.memoryDate?.toISOString().slice(0, 10) ?? null,
    createdAt: photo.createdAt.toISOString(),
    updatedAt: photo.updatedAt.toISOString(),
    imageUrl: `/api/photos/${photo.id}/image`,
    thumbnailUrl: `/api/photos/${photo.id}/thumbnail`,
  };
}

async function photosWithCategories(database: Prisma.TransactionClient, familyId: string, photos: PhotoRow[]) {
  const ids = [...new Set(photos.flatMap(({ categoryId }) => categoryId === null ? [] : [categoryId]))];
  const categories = ids.length ? await database.category.findMany({
    where: { familyId, id: { in: ids } }, select: { id: true, name: true },
  }) : [];
  const byId = new Map(categories.map((category) => [category.id, category]));
  return photos.map((photo) => photoDto(photo, byId.get(photo.categoryId ?? "") ?? null));
}

export async function listPhotos(database: PrismaClient, familyId: string, categoryId: string | undefined) {
  if (categoryId !== undefined) await getCategory(database, familyId, categoryId);
  const photos = await database.photo.findMany({
    where: { familyId, categoryId },
    select: photoFields,
    orderBy: [{ memoryDate: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }, { id: "asc" }],
  });
  return photosWithCategories(database, familyId, photos);
}

export async function getPhoto(database: PrismaClient, familyId: string, id: string) {
  const photo = await database.photo.findUnique({ where: { id, familyId }, select: photoFields });
  if (!photo) throw missingPhoto();
  const [data] = await photosWithCategories(database, familyId, [photo]);
  return data;
}

export function titleFromFilename(filename: string) {
  const stem = win32.parse(filename).name.replace(/[\p{C}<>:"/\\|?*]/gu, "").trim();
  return [...stem].slice(0, 200).join("").trim() || "Untitled photo";
}

export async function createPhoto(
  database: PrismaClient,
  storage: LocalStorage,
  actor: { familyId: string; id: string },
  metadata: PhotoMetadata & { title: string },
  images: { image: Buffer; thumbnail: Buffer },
  signal: AbortSignal,
) {
  const familyId = actor.familyId;
  const id = randomUUID();
  const imageKey = `${randomUUID()}.webp`;
  const thumbnailKey = `${randomUUID()}.webp`;
  const written: string[] = [];
  try {
    signal.throwIfAborted();
    await storage.put(imageKey, images.image);
    written.push(imageKey);
    await storage.put(thumbnailKey, images.thumbnail);
    written.push(thumbnailKey);
    signal.throwIfAborted();
  } catch (error) {
    await removeMedia(storage, written);
    throw error;
  }

  let readyToCommit = false;
  try {
    return await database.$transaction(async (transaction) => {
      if (metadata.categoryId) await lockCategory(transaction, familyId, metadata.categoryId);
      signal.throwIfAborted();
      const photo = await transaction.photo.create({
        data: { ...metadata, id, familyId, uploadedById: actor.id, imageKey, thumbnailKey },
        select: photoFields,
      });
      const [data] = await photosWithCategories(transaction, familyId, [photo]);
      readyToCommit = true;
      return data;
    });
  } catch (error) {
    // A connection failure at COMMIT can leave the result unknown.
    if (readyToCommit) console.error("Photo commit could not be verified; media cleanup deferred.");
    else await removeMedia(storage, written);
    throw error;
  }
}

export async function updatePhoto(database: PrismaClient, familyId: string, id: string, metadata: PhotoMetadata) {
  return database.$transaction(async (transaction) => {
    if (metadata.categoryId) await lockCategory(transaction, familyId, metadata.categoryId);
    const photo = await transaction.photo.update({ where: { id, familyId }, data: metadata, select: photoFields });
    const [data] = await photosWithCategories(transaction, familyId, [photo]);
    return data;
  }).catch(handleMissingPhoto);
}

function handleMissingPhoto(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") throw missingPhoto();
  throw error;
}

export async function deletePhoto(database: PrismaClient, storage: LocalStorage, familyId: string, id: string) {
  const { imageKey, thumbnailKey } = await database.photo.delete({
    where: { id, familyId }, select: { imageKey: true, thumbnailKey: true },
  }).catch(handleMissingPhoto);
  await removeMedia(storage, [imageKey, thumbnailKey]);
}

export async function openPhotoMedia(
  database: PrismaClient, storage: LocalStorage, familyId: string, id: string, variant: "image" | "thumbnail",
) {
  const keys = await database.photo.findUnique({
    where: { id, familyId }, select: { imageKey: true, thumbnailKey: true },
  });
  if (!keys) throw missingPhoto();
  const media = await storage.open(variant === "image" ? keys.imageKey : keys.thumbnailKey);
  if (!media) {
    console.warn("Photo media is missing or inaccessible.");
    throw new HttpError(404, "NOT_FOUND", "Photo media not found.");
  }
  return media;
}
