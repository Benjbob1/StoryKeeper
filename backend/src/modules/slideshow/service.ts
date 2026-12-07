import type { PrismaClient } from "../../generated/prisma/client.ts";
import { lockSong } from "../music/service.ts";
import { listPhotos } from "../photos/service.ts";

const settingsFields = { displayDuration: true, autoplay: true, backgroundSongId: true } as const;
const defaults = { displayDuration: 5, autoplay: true, backgroundSongId: null };
type SettingsPatch = {
  displayDuration?: number;
  autoplay?: boolean;
  backgroundSongId?: string | null;
};

export async function getSettings(database: PrismaClient, familyId: string) {
  const settings = await database.slideshowSettings.findUnique({ where: { familyId }, select: settingsFields });
  return settings ?? defaults;
}

export async function getSlideshow(database: PrismaClient, familyId: string) {
  const [settings, photos] = await Promise.all([getSettings(database, familyId), listPhotos(database, familyId)]);
  return { settings, photos };
}

export function updateSettings(database: PrismaClient, familyId: string, patch: SettingsPatch) {
  return database.$transaction(async (transaction) => {
    if (patch.backgroundSongId) await lockSong(transaction, familyId, patch.backgroundSongId);
    return transaction.slideshowSettings.upsert({
      where: { familyId },
      create: { familyId, ...patch },
      update: patch,
      select: settingsFields,
    });
  });
}
