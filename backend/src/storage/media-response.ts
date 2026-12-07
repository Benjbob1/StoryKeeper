import { pipeline } from "node:stream/promises";
import type { Request, Response } from "express";
import { HttpError } from "../middleware/errors.ts";
import type { LocalStorage } from "./local.ts";

type OpenMedia = NonNullable<Awaited<ReturnType<LocalStorage["open"]>>>;

export async function openStoredMedia(storage: LocalStorage, key: string | null) {
  if (key !== null) {
    const media = await storage.open(key);
    if (media) return media;
    console.warn("Media file is missing or inaccessible.");
  }
  throw new HttpError(404, "NOT_FOUND", "Media not found.");
}

export async function sendImage(request: Request, response: Response, { file, size }: OpenMedia) {
  response.set({ "Content-Type": "image/webp", "Content-Length": String(size) });
  if (request.method === "HEAD") {
    await file.close();
    response.end();
    return;
  }
  await pipeline(file.createReadStream(), response);
}

function byteRange(header: string, size: number) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2]) || size === 0) return null;

  const last = BigInt(size - 1);
  if (!match[1]) {
    const suffix = BigInt(match[2]);
    if (suffix === 0n) return null;
    return { start: suffix >= BigInt(size) ? 0 : size - Number(suffix), end: size - 1 };
  }

  const start = BigInt(match[1]);
  const end = match[2] ? BigInt(match[2]) : last;
  if (start > last || end < start) return null;
  return { start: Number(start), end: Number(end > last ? last : end) };
}

export async function sendAudio(request: Request, response: Response, { file, size }: OpenMedia) {
  response.set("Accept-Ranges", "bytes");
  // Range applies to GET. There is no validator to match against If-Range.
  const header = request.method === "GET" && !request.get("If-Range") ? request.get("Range") : undefined;
  const range = header === undefined ? undefined : byteRange(header, size);
  if (range === null) {
    await file.close();
    response.status(416).set({ "Content-Range": `bytes */${size}`, "Content-Length": "0" }).end();
    return;
  }

  response.set({
    "Content-Type": "audio/mpeg",
    "Content-Length": String(range ? range.end - range.start + 1 : size),
  });
  if (range) response.status(206).set("Content-Range", `bytes ${range.start}-${range.end}/${size}`);
  if (request.method === "HEAD") {
    await file.close();
    response.end();
    return;
  }
  await pipeline(file.createReadStream(range), response);
}
