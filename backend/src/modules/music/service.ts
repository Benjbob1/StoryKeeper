import { randomUUID } from "node:crypto";
import { Prisma } from "../../generated/prisma/client.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";
import { removeMedia } from "../../storage/local.ts";
import type { LocalStorage } from "../../storage/local.ts";
import { openStoredMedia } from "../../storage/media-response.ts";
import { newImageMedia, writeMedia } from "../../storage/media-write.ts";
import type { ImagePair } from "../../storage/media-write.ts";

type SongMetadata = { title?: string; artist?: string | null };
type CoverKeys = { coverKey: string | null; coverThumbKey: string | null };
const coverFields = { coverKey: true, coverThumbKey: true } as const;
const mediaFields = { audioKey: true, ...coverFields } as const;
const songFields = { id: true, title: true, artist: true, createdAt: true, updatedAt: true, ...coverFields } as const;

function songDto({ coverKey, coverThumbKey, createdAt, updatedAt, ...song }:
  Prisma.SongGetPayload<{ select: typeof songFields }>) {
  const url = `/api/music/${song.id}`;
  return {
    ...song,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    audioUrl: `${url}/audio`,
    coverUrl: coverKey === null ? null : `${url}/cover`,
    thumbnailUrl: coverThumbKey === null ? null : `${url}/thumbnail`,
  };
}

function missingSong() {
  return new HttpError(404, "NOT_FOUND", "Song not found.");
}

function handleMissingSong(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") throw missingSong();
  throw error;
}

export async function listSongs(database: PrismaClient, familyId: string) {
  const songs = await database.song.findMany({
    where: { familyId }, select: songFields, orderBy: [{ title: "asc" }, { id: "asc" }],
  });
  return songs.map(songDto);
}

export async function getSong(database: PrismaClient, familyId: string, id: string) {
  const song = await database.song.findUnique({ where: { id, familyId }, select: songFields });
  if (!song) throw missingSong();
  return songDto(song);
}

export async function lockSong(database: Prisma.TransactionClient, familyId: string, id: string) {
  // Keep the validated song available until the settings write commits.
  const [song] = await database.$queryRaw<{ id: string }[]>`
    SELECT id FROM songs WHERE id = ${id}::uuid AND family_id = ${familyId}::uuid FOR KEY SHARE
  `;
  if (!song) throw missingSong();
}

export async function createSong(
  database: PrismaClient, storage: LocalStorage, familyId: string, metadata: SongMetadata & { title: string },
  audioPath: string, images: ImagePair | undefined, signal: AbortSignal,
) {
  const audioKey = `${randomUUID()}.mp3`;
  const cover = images && newImageMedia(images);
  const files = [{ key: audioKey, input: { path: audioPath } }, ...(cover?.files ?? [])];

  const song = await writeMedia(database, storage, files, signal, (transaction) => transaction.song.create({
    data: { familyId, ...metadata, audioKey, coverKey: cover?.imageKey, coverThumbKey: cover?.thumbnailKey },
    select: songFields,
  }));
  return songDto(song);
}

export async function updateSong(database: PrismaClient, familyId: string, id: string, metadata: SongMetadata) {
  const song = await database.song.update({
    where: { id, familyId }, data: metadata, select: songFields,
  }).catch(handleMissingSong);
  return songDto(song);
}

export async function getCoverKeys(database: Prisma.TransactionClient, familyId: string, id: string) {
  const keys = await database.song.findUnique({ where: { id, familyId }, select: coverFields });
  if (!keys) throw missingSong();
  return keys;
}

async function updateCover(
  database: Prisma.TransactionClient, familyId: string, id: string, previous: CoverKeys, next: CoverKeys,
) {
  const songs = await database.song.updateManyAndReturn({
    where: { id, familyId, ...previous }, data: next, select: songFields,
  });
  if (songs.length === 0) {
    await getCoverKeys(database, familyId, id);
    throw new HttpError(409, "CONFLICT", "The album cover has changed.");
  }
  return songs[0];
}

export async function replaceCover(
  database: PrismaClient, storage: LocalStorage, familyId: string, id: string,
  previous: CoverKeys, images: ImagePair, signal: AbortSignal,
) {
  const { imageKey, thumbnailKey, files } = newImageMedia(images);
  const song = await writeMedia(database, storage, files, signal, (transaction) =>
    updateCover(transaction, familyId, id, previous, { coverKey: imageKey, coverThumbKey: thumbnailKey }));
  await removeMedia(storage, [previous.coverKey, previous.coverThumbKey]);
  return songDto(song);
}

export async function deleteCover(database: PrismaClient, storage: LocalStorage, familyId: string, id: string) {
  const previous = await getCoverKeys(database, familyId, id);
  if (previous.coverKey === null) return;
  await updateCover(database, familyId, id, previous, { coverKey: null, coverThumbKey: null });
  await removeMedia(storage, [previous.coverKey, previous.coverThumbKey]);
}

export async function deleteSong(database: PrismaClient, storage: LocalStorage, familyId: string, id: string) {
  // The existing slideshow foreign key clears references atomically with the song deletion.
  const keys = await database.song.delete({ where: { id, familyId }, select: mediaFields }).catch(handleMissingSong);
  await removeMedia(storage, [keys.audioKey, keys.coverKey, keys.coverThumbKey]);
}

export async function openSongMedia(
  database: PrismaClient, storage: LocalStorage, familyId: string, id: string, variant: "audio" | "cover" | "thumbnail",
) {
  const keys = await database.song.findUnique({ where: { id, familyId }, select: mediaFields });
  if (!keys) throw missingSong();
  return openStoredMedia(storage, keys[variant === "audio" ? "audioKey" : variant === "cover" ? "coverKey" : "coverThumbKey"]);
}
