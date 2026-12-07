import { rm } from "node:fs/promises";
import type { Writable } from "node:stream";
import type { Request, Response } from "express";
import multer from "multer";
import { HttpError } from "../middleware/errors.ts";
import { maxImageBytes, withImageJob } from "./images.ts";
import type { LocalStorage } from "./local.ts";

const maxMultipartBytes = maxImageBytes + 128 * 1024;
const malformedMultipart = new Set([
  "Malformed content type", "Multipart: Boundary not found", "Malformed part header",
  "Unexpected end of form", "Unexpected end of file", "Unexpected end of multipart data",
]);

function tooLarge() {
  return new HttpError(413, "UPLOAD_TOO_LARGE", "Image upload is too large.");
}

function invalidUpload() {
  return new HttpError(400, "INVALID_INPUT", "Expected one image and valid multipart fields.");
}

function limitMultipart(request: Request, parser: Writable) {
  let bytes = 0;
  const count = (chunk: Buffer) => {
    bytes += chunk.length;
    if (bytes <= maxMultipartBytes) return;
    request.off("data", count);
    request.unpipe(parser);
    parser.destroy(tooLarge());
  };
  request.on("data", count);
  request.once("close", () => request.off("data", count));
  request.pipe(parser);
}

async function parseUpload(request: Request, response: Response, directory: string) {
  const options = {
    storage: multer.diskStorage({ destination: (_req, _file, done) => done(null, directory) }),
    limits: {
      files: 1, fields: 4, parts: 5, fileSize: maxImageBytes, fieldSize: 8_000,
      fieldNameSize: 32, fieldNestingDepth: 0,
    },
    defParamCharset: "utf8",
    streamHandler: limitMultipart,
  } satisfies multer.Options & { streamHandler: typeof limitMultipart };

  try {
    await new Promise<void>((done, reject) => {
      multer(options).single("image")(request, response, (error?: unknown) => error ? reject(error) : done());
    });
  } catch (error) {
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") throw tooLarge();
      throw invalidUpload();
    }
    if (error instanceof Error && malformedMultipart.has(error.message)) throw invalidUpload();
    throw error;
  }
  if (!request.file) throw invalidUpload();
  return request.file;
}

export async function withPhotoUpload<T>(
  request: Request,
  response: Response,
  storage: LocalStorage,
  job: (file: Express.Multer.File, transformImage: () => Promise<{ image: Buffer; thumbnail: Buffer }>,
    signal: AbortSignal) => Promise<T>,
) {
  if (!request.is("multipart/form-data")) throw invalidUpload();
  if (Number(request.get("Content-Length")) > maxMultipartBytes) throw tooLarge();
  const controller = new AbortController();
  const abort = () => controller.abort();
  response.once("close", abort);
  if (response.destroyed || request.aborted) abort();
  try {
    return await withImageJob(controller.signal, async (transformImage) => {
      const directory = await storage.temporaryDirectory(".upload-");
      try {
        controller.signal.throwIfAborted();
        const file = await parseUpload(request, response, directory);
        controller.signal.throwIfAborted();
        return await job(file, () => transformImage(file.path), controller.signal);
      } finally {
        await rm(directory, { recursive: true, force: true, maxRetries: 3 })
          .catch(() => console.error("Temporary image cleanup failed."));
      }
    });
  } finally {
    response.off("close", abort);
  }
}
