import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/client.ts";
import { removeMedia } from "./local.ts";
import type { LocalStorage } from "./local.ts";

export type ImagePair = { image: Buffer; thumbnail: Buffer };
type NewMedia = { key: string; input: Buffer | { path: string } };

export function newImageMedia({ image, thumbnail }: ImagePair) {
  const imageKey = `${randomUUID()}.webp`;
  const thumbnailKey = `${randomUUID()}.webp`;
  return { imageKey, thumbnailKey, files: [{ key: imageKey, input: image }, { key: thumbnailKey, input: thumbnail }] };
}

export async function writeMedia<T>(
  database: PrismaClient,
  storage: LocalStorage,
  files: NewMedia[],
  signal: AbortSignal,
  write: (transaction: Prisma.TransactionClient) => Promise<T>,
) {
  const written: string[] = [];
  let readyToCommit = false;
  try {
    for (const { key, input } of files) {
      signal.throwIfAborted();
      await storage.put(key, input);
      written.push(key);
    }

    return await database.$transaction(async (transaction) => {
      signal.throwIfAborted();
      const data = await write(transaction);
      signal.throwIfAborted();
      readyToCommit = true;
      return data;
    });
  } catch (error) {
    // If the connection drops at COMMIT, keeping the files protects a possibly committed row.
    if (readyToCommit) console.error("Media commit could not be verified; cleanup deferred.");
    else await removeMedia(storage, written);
    throw error;
  }
}
