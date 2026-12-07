import { rm } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import type { PrismaClient } from "../src/generated/prisma/client.ts";
import { createMember } from "../src/modules/family/service.ts";
import { withImageJob } from "../src/storage/images.ts";
import type { LocalStorage } from "../src/storage/local.ts";

const portraits = [
  { id: "715d9e26-da1d-44f1-af68-fbb129d8c6b0", name: "Ada Linden", relationship: "Sister", color: "#465f8d", skin: "#e5aa80", hair: "#4b301c" },
  { id: "e652670b-4dd7-4e20-a372-fabdee081afa", name: "Ben Linden", relationship: "Son", color: "#517755", skin: "#ab6c46", hair: "#221810" },
  { id: "b441138d-5d1a-4aeb-8910-7da64e1eb99d", name: "Clara Linden", relationship: "Niece", color: "#815479", skin: "#f0bf9a", hair: "#a34f30" },
  { id: "0e1a3ca3-450c-4739-8ed7-4401d180d4a0", name: "David Linden", relationship: "Brother", color: "#a26239", skin: "#c58d66", hair: "#72645f" },
];

export async function seedDemoPortraits(database: PrismaClient, storage: LocalStorage, familyId: string) {
  await storage.initialize();
  for (const { id, name, relationship, color, skin, hair } of portraits) {
    if (await database.familyMember.findUnique({ where: { id, familyId }, select: { id: true } })) continue;
    const signal = new AbortController().signal;
    await withImageJob(signal, async (transform) => {
      const directory = await storage.temporaryDirectory(".upload-");
      try {
        const path = join(directory, "portrait.png");
        const portrait = Buffer.from(`
          <svg width="480" height="480" xmlns="http://www.w3.org/2000/svg">
            <path fill="${color}" d="M0 0h480v480H0z"/>
            <circle cx="240" cy="214" r="152" fill="${hair}"/>
            <path fill="#f3e8d1" d="M47 480c23-100 91-147 193-147s170 47 193 147Z"/>
            <ellipse cx="240" cy="222" rx="112" ry="129" fill="${skin}"/>
            <path fill="${hair}" d="M110 191c-4-70 47-124 130-124 73 0 116 48 129 116-53-5-112-30-148-69-27 49-58 72-111 77Z"/>
            <circle cx="200" cy="219" r="10" fill="#28231e"/>
            <circle cx="280" cy="219" r="10" fill="#28231e"/>
            <path d="M207 278q33 28 66 0" fill="none" stroke="#432e2b" stroke-width="9" stroke-linecap="round"/>
          </svg>`);
        await sharp(portrait).png().toFile(path);
        await createMember(database, storage, familyId, { name, relationship }, await transform(path), signal, id);
      } finally {
        await rm(directory, { recursive: true, force: true, maxRetries: 3 });
      }
    });
  }
}
