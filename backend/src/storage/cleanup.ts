import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { loadLocalEnv, readConfig } from "../config.ts";
import { createDatabase } from "../db.ts";
import { LocalStorage, mediaKey } from "./local.ts";

const args = process.argv.slice(2);
const apply = args.length === 1 && args[0] === "--apply";
if (args.length && !apply) throw new Error("Usage: node dist/storage/cleanup.js [--apply]");

loadLocalEnv();
const config = readConfig(process.env);
const storage = new LocalStorage(config.MEDIA_ROOT);
const database = createDatabase(config.DATABASE_URL);
const cutoff = Date.now() - 24 * 60 * 60_000;

try {
  await storage.checkRoot();
  const [photos, members, songs] = await database.$transaction([
    database.photo.findMany({ select: { imageKey: true, thumbnailKey: true } }),
    database.familyMember.findMany({ select: { imageKey: true, thumbnailKey: true } }),
    database.song.findMany({ select: { audioKey: true, coverKey: true, coverThumbKey: true } }),
  ], { isolationLevel: "RepeatableRead" });
  const referenced = new Set([
    ...[...photos, ...members].flatMap(({ imageKey, thumbnailKey }) => [imageKey, thumbnailKey]),
    ...songs.flatMap(({ audioKey, coverKey, coverThumbKey }) => [audioKey, coverKey, coverThumbKey]),
  ]);
  let candidates = 0;
  for (const entry of await readdir(storage.root, { withFileTypes: true })) {
    const orphan = entry.isFile() && mediaKey.test(entry.name) && !referenced.has(entry.name);
    const abandonedUpload = entry.isDirectory() && /^\.upload-[A-Za-z0-9]{6}$/.test(entry.name);
    if (!orphan && !abandonedUpload) continue;
    const path = join(storage.root, entry.name);
    const stats = await lstat(path);
    if (stats.mtimeMs > cutoff || stats.isSymbolicLink()) continue;
    candidates++;
    if (apply && orphan) await storage.delete(entry.name);
    if (apply && abandonedUpload) await rm(path, { recursive: true, force: true });
  }
  console.log(apply ? `Removed ${candidates} stale media entries.` : `Found ${candidates} stale media entries.`);
} catch {
  console.error("Media cleanup failed.");
  process.exitCode = 1;
} finally {
  await database.$disconnect();
}
