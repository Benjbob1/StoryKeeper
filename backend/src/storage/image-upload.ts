import { rm } from "node:fs/promises";
import { pipeline, Transform } from "node:stream";
import type { Writable } from "node:stream";
import type { Request, Response } from "express";
import multer from "multer";
import { HttpError } from "../middleware/errors.ts";
import { maxImageBytes, withImageJob } from "./images.ts";
import type { LocalStorage } from "./local.ts";

const multipartOverheadBytes = 128 * 1024;
const malformedMultipart = new Set([
  "Malformed content type", "Multipart: Boundary not found", "Malformed part header",
  "Unexpected end of form", "Unexpected end of file", "Unexpected end of multipart data",
]);

function tooLarge() {
  return new HttpError(413, "UPLOAD_TOO_LARGE", "Media upload is too large.");
}

function invalidUpload() {
  return new HttpError(400, "INVALID_INPUT", "Expected valid multipart files and fields.");
}

function limitMultipart(request: Request, parser: Writable, maxMultipartBytes: number) {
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

type UploadFile = { name: string; maxBytes: number };
type StagedFiles = Record<string, Express.Multer.File[] | undefined>;

function boundedDiskStorage(directory: string, files: UploadFile[], largestFile: number): multer.StorageEngine {
  const disk = multer.diskStorage({ destination: (_req, _file, done) => done(null, directory) });
  return {
    _handleFile(request, file, done) {
      const maxBytes = files.find(({ name }) => name === file.fieldname)?.maxBytes ?? largestFile;
      if (maxBytes < largestFile) {
        let bytes = 0;
        const source = file.stream;
        const bounded = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            bytes += chunk.length;
            if (bytes > maxBytes) callback(tooLarge());
            else callback(null, chunk);
          },
        });
        // Keep Multer's file object so its disk engine tracks and closes the same write on abort.
        Object.defineProperty(file, "stream", { value: bounded });
        pipeline(source, bounded, () => { /* Multer handles stream errors and rolls back staging. */ });
      }
      disk._handleFile(request, file, done);
    },
    _removeFile: disk._removeFile.bind(disk),
  };
}

async function parseUpload(
  request: Request,
  response: Response,
  directory: string,
  files: UploadFile[],
  fields: number,
  maxMultipartBytes: number,
) {
  const largestFile = Math.max(...files.map(({ maxBytes }) => maxBytes));
  const options = {
    storage: boundedDiskStorage(directory, files, largestFile),
    limits: {
      files: files.length, fields, parts: files.length + fields,
      fileSize: largestFile, fieldSize: 8_000,
      fieldNameSize: 32, fieldNestingDepth: 0,
    },
    defParamCharset: "utf8",
    streamHandler: (req: Request, parser: Writable) => limitMultipart(req, parser, maxMultipartBytes),
  } satisfies multer.Options & { streamHandler: (req: Request, parser: Writable) => void };

  try {
    await new Promise<void>((done, reject) => {
      const upload = multer(options).fields(files.map(({ name }) => ({ name, maxCount: 1 })));
      upload(request, response, (error?: unknown) => error ? reject(error) : done());
    });
  } catch (error) {
    if (error instanceof multer.MulterError) {
      if (error.code === "LIMIT_FILE_SIZE") throw tooLarge();
      throw invalidUpload();
    }
    if (error instanceof Error && malformedMultipart.has(error.message)) throw invalidUpload();
    throw error;
  }
  const staged = request.files as StagedFiles;
  for (const { name, maxBytes } of files) {
    if ((staged[name]?.[0].size ?? 0) > maxBytes) throw tooLarge();
  }
  return staged;
}

export function requireUpload(files: StagedFiles, name: string) {
  const file = files[name]?.[0];
  if (!file) throw invalidUpload();
  return file;
}

export async function withMediaUpload<T>(
  request: Request,
  response: Response,
  storage: LocalStorage,
  files: UploadFile[],
  fields: number,
  job: (files: StagedFiles, transformImage: (path: string) => Promise<{ image: Buffer; thumbnail: Buffer }>,
    signal: AbortSignal) => Promise<T>,
) {
  const maxMultipartBytes = files.reduce((total, { maxBytes }) => total + maxBytes, multipartOverheadBytes);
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
        const staged = await parseUpload(request, response, directory, files, fields, maxMultipartBytes);
        controller.signal.throwIfAborted();
        return await job(staged, transformImage, controller.signal);
      } finally {
        await rm(directory, { recursive: true, force: true, maxRetries: 3 })
          .catch(() => console.error("Temporary upload cleanup failed."));
      }
    });
  } catch (error) {
    if (error instanceof HttpError && error.code === "UPLOAD_BUSY") response.set("Connection", "close");
    throw error;
  } finally {
    response.off("close", abort);
  }
}

export const imageUpload = { name: "image", maxBytes: maxImageBytes };
export const coverUpload = { name: "cover", maxBytes: maxImageBytes };
