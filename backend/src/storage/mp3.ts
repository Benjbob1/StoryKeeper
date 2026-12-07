import { open } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { MPEGDecoder } from "mpg123-decoder";
import { HttpError } from "../middleware/errors.ts";

export const maxAudioBytes = 50 * 1024 * 1024;
const mpeg1Bitrates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
const mpeg2Bitrates = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];
const sampleRates = [44_100, 48_000, 32_000];

function invalidAudio() {
  return new HttpError(422, "UNPROCESSABLE_MEDIA", "MP3 audio could not be processed.");
}

function isLayer3(data: Buffer, offset: number) {
  return data[offset] === 0xff && (data[offset + 1] & 0xe6) === 0xe2;
}

function frameLength(data: Buffer, offset: number) {
  if (!isLayer3(data, offset)) throw invalidAudio();
  const version = (data[offset + 1] >> 3) & 3;
  const isMpeg1 = version === 3;
  const bitrate = (isMpeg1 ? mpeg1Bitrates : mpeg2Bitrates)[data[offset + 2] >> 4];
  const rate = sampleRates[(data[offset + 2] >> 2) & 3];
  if (version === 1 || !bitrate || !rate || (data[offset + 3] & 3) === 2) throw invalidAudio();
  const rateDivisor = isMpeg1 ? 1 : version === 2 ? 2 : 4;
  const padding = (data[offset + 2] >> 1) & 1;
  return Math.floor((isMpeg1 ? 144_000 : 72_000) * bitrate * rateDivisor / rate) + padding;
}

function validateSideInfo(data: Buffer, offset: number, length: number) {
  const mpeg1 = (data[offset + 1] & 0x18) === 0x18;
  const mono = (data[offset + 3] & 0xc0) === 0xc0;
  const headerBytes = (data[offset + 1] & 1) === 0 ? 6 : 4; // Includes an optional CRC word.
  const sideBytes = mpeg1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  const mainBytes = length - headerBytes - sideBytes;
  if (mainBytes < 0) throw invalidAudio();

  let bit = (offset + headerBytes) * 8;
  function readBits(count: number) {
    let value = 0;
    for (let index = 0; index < count; index++, bit++) {
      value = (value << 1) | ((data[bit >> 3] >> (7 - (bit & 7))) & 1);
    }
    return value;
  }

  // Decoders can conceal bad frames. Check the Layer III side information before decoding.
  const reservoirBytes = readBits(mpeg1 ? 9 : 8);
  bit += mpeg1 ? (mono ? 9 : 11) : (mono ? 1 : 2); // Private bits and MPEG-1 scale-factor flags.
  const entries = (mpeg1 ? 2 : 1) * (mono ? 1 : 2); // Granules times channels.
  let encodedBits = 0;
  for (let entry = 0; entry < entries; entry++) {
    const nextEntry = bit + (mpeg1 ? 59 : 63);
    encodedBits += readBits(12);
    const bigValues = readBits(9);
    if (bigValues > 288) throw invalidAudio();
    bit += mpeg1 ? 12 : 17; // Global gain and scale-factor compression.
    if (readBits(1) && readBits(2) === 0) throw invalidAudio();
    bit = nextEntry;
  }
  if (encodedBits > (reservoirBytes + mainBytes) * 8) throw invalidAudio();
}

async function readAt(file: FileHandle, buffer: Buffer, length: number, position: number) {
  let total = 0;
  while (total < length) {
    const { bytesRead } = await file.read(buffer, total, length - total, position + total);
    if (bytesRead === 0) throw invalidAudio();
    total += bytesRead;
  }
  return buffer.subarray(0, length);
}

function id3Start(header: Buffer) {
  if (header.length !== 10 || ![2, 3, 4].includes(header[3]) ||
      header[4] === 0xff || header.subarray(6).some((value) => value > 0x7f)) throw invalidAudio();
  const flags = header[5];
  const allowedFlags = header[3] === 2 ? 0xc0 : header[3] === 3 ? 0xe0 : 0xf0;
  if ((flags & ~allowedFlags) !== 0) throw invalidAudio();
  const tagSize = header.subarray(6).reduce((size, value) => (size << 7) + value, 0);
  return { start: 10 + tagSize, footer: header[3] === 4 && (flags & 0x10) !== 0 };
}

export async function validateMp3(path: string, signal: AbortSignal) {
  const file = await open(path, "r");
  try {
    const { size } = await file.stat();
    if (size > maxAudioBytes) throw new HttpError(413, "UPLOAD_TOO_LARGE", "MP3 exceeds 50 MiB.");

    const buffer = Buffer.alloc(16 * 1024);
    const header = await readAt(file, buffer, Math.min(10, size), 0);
    let position = 0;
    if (header.toString("ascii", 0, 3) === "ID3") {
      const { start, footer } = id3Start(header);
      position = start;
      if (footer) {
        const tagFields = Buffer.from(header.subarray(3));
        if (start + 10 > size) throw invalidAudio();
        const footerHeader = await readAt(file, buffer, 10, start);
        if (footerHeader.toString("ascii", 0, 3) !== "3DI" || !footerHeader.subarray(3).equals(tagFields)) {
          throw invalidAudio();
        }
        position += 10;
      }
    } else if (!isLayer3(header, 0)) {
      throw new HttpError(415, "UNSUPPORTED_MEDIA", "Expected MP3 audio.");
    }

    let end = size;
    if (size - position >= 128) {
      const tail = await readAt(file, buffer, 3, size - 128);
      if (tail.toString("ascii") === "TAG") end -= 128;
    }
    if (end - position < 4) throw invalidAudio();

    const decoder = new MPEGDecoder({ enableGapless: false });
    await decoder.ready;
    try {
      let samples = 0;
      while (position < end) {
        signal.throwIfAborted();
        const chunk = await readAt(file, buffer, Math.min(buffer.length, end - position), position);
        let consumed = 0;
        // Check contiguous frames because the decoder can otherwise recover by skipping garbage.
        while (consumed + 4 <= chunk.length) {
          const length = frameLength(chunk, consumed);
          if (consumed + length > chunk.length) break;
          validateSideInfo(chunk, consumed, length);
          consumed += length;
        }
        if (!consumed || (chunk.length < buffer.length && consumed !== chunk.length)) throw invalidAudio();
        const decoded = decoder.decode(chunk.subarray(0, consumed));
        if (decoded.errors.length) throw invalidAudio();
        samples += decoded.samplesDecoded;
        position += consumed;
      }
      if (!samples) throw invalidAudio();
    } finally {
      decoder.free();
    }
  } finally {
    await file.close();
  }
}
