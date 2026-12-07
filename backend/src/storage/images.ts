import { open } from "node:fs/promises";
import sharp from "sharp";
import type { Metadata } from "sharp";
import { HttpError } from "../middleware/errors.ts";

export const maxImageBytes = 25 * 1024 * 1024;
const maxPixels = 50_000_000;
const maxThumbnailBytes = 200_000;

// libvips can keep decoded file inputs open in its operation cache on Windows.
sharp.cache(false);

function signature(header: Buffer) {
  if (header.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return "jpeg";
  if (header.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "png";
  if (header.toString("ascii", 0, 4) === "RIFF" && header.toString("ascii", 8, 12) === "WEBP") return "webp";
  if (["GIF87a", "GIF89a"].includes(header.toString("ascii", 0, 6))) return "gif";
  if (["49492a00", "4d4d002a", "49492b00", "4d4d002b"].includes(header.subarray(0, 4).toString("hex"))) {
    return "tiff";
  }
  if (header.length >= 16 && header.toString("ascii", 4, 8) === "ftyp") {
    for (let offset = 8; offset + 4 <= Math.min(header.length, header.readUInt32BE(0)); offset += 4) {
      if (offset !== 12 && ["avif", "avis"].includes(header.toString("ascii", offset, offset + 4))) return "heif";
    }
  }
}

function unsupportedImage() {
  return new HttpError(415, "UNSUPPORTED_MEDIA", "Unsupported image format.");
}

function invalidImage() {
  return new HttpError(422, "UNPROCESSABLE_MEDIA", "Image could not be processed.");
}

async function processImage(path: string) {
  const file = await open(path, "r");
  let format: ReturnType<typeof signature>;
  try {
    const stats = await file.stat();
    if (stats.size > maxImageBytes) throw new HttpError(413, "UPLOAD_TOO_LARGE", "Image exceeds 25 MiB.");
    const header = Buffer.alloc(4096);
    const { bytesRead } = await file.read(header);
    format = signature(header.subarray(0, bytesRead));
  } finally {
    await file.close();
  }
  if (!format) throw unsupportedImage();

  const input = sharp(path, { pages: 1, limitInputPixels: maxPixels, failOn: "warning" });
  let metadata: Metadata;
  try {
    metadata = await input.metadata();
  } catch {
    throw invalidImage();
  }
  if (metadata.format !== format || (format === "heif" && metadata.compression !== "av1")) {
    throw unsupportedImage();
  }
  if (!metadata.width || !metadata.height || metadata.width * metadata.height > maxPixels) throw invalidImage();

  const render = (size: number, quality: number) => input.clone()
    .autoOrient()
    .resize(size, size, { fit: "inside", withoutEnlargement: true })
    .webp({ quality })
    .timeout({ seconds: 30 })
    .toBuffer();

  try {
    const image = await render(2048, 85);
    for (const quality of [80, 65, 50, 35, 20]) {
      const thumbnail = await render(400, quality);
      if (thumbnail.length <= maxThumbnailBytes) return { image, thumbnail };
    }
    return { image, thumbnail: await render(256, 65) };
  } catch {
    throw invalidImage();
  }
}

// Hold a slot from multipart parsing through cleanup. Waiting requests do not stage files.
const waiters: (() => void)[] = [];
let activeJobs = 0;

function uploadBusy() {
  return new HttpError(503, "UPLOAD_BUSY", "The upload service is busy. Try again shortly.");
}

async function acquireSlot(signal: AbortSignal) {
  signal.throwIfAborted();
  if (activeJobs < 2) {
    activeJobs++;
    return;
  }
  if (waiters.length >= 4) throw uploadBusy();

  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(deadline);
      signal.removeEventListener("abort", abort);
    };
    const ready = () => {
      cleanup();
      resolve();
    };
    const cancel = (reason: unknown) => {
      waiters.splice(waiters.indexOf(ready), 1);
      cleanup();
      reject(reason);
    };
    const abort = () => cancel(signal.reason);
    const deadline = setTimeout(() => cancel(uploadBusy()), 15_000);
    signal.addEventListener("abort", abort, { once: true });
    waiters.push(ready);
  });
}

export async function withImageJob<T>(signal: AbortSignal, job: (transformImage: typeof processImage) => Promise<T>) {
  await acquireSlot(signal);
  try {
    signal.throwIfAborted();
    return await job(processImage);
  } finally {
    const next = waiters.shift();
    if (next) next();
    else activeJobs--;
  }
}
