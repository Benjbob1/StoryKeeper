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

// Hold a slot from multipart parsing through cleanup, bounding staging disk and decoding together.
const imageSlots = new Array<Promise<void> | undefined>(2).fill(undefined);

export async function withImageJob<T>(signal: AbortSignal, job: (transformImage: typeof processImage) => Promise<T>) {
  while (true) {
    signal.throwIfAborted();
    const freeSlot = imageSlots.indexOf(undefined);
    if (freeSlot !== -1) {
      const { promise, resolve } = Promise.withResolvers<void>();
      imageSlots[freeSlot] = promise;
      try {
        return await job(processImage);
      } finally {
        imageSlots[freeSlot] = undefined;
        resolve();
      }
    }

    await new Promise<void>((ready, reject) => {
      const abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
      void Promise.race(imageSlots).then(() => {
        signal.removeEventListener("abort", abort);
        ready();
      });
    });
  }
}
