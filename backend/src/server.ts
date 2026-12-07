import { mkdir, mkdtemp, rmdir } from "node:fs/promises";
import { resolve } from "node:path";
import { createApp } from "./app.ts";
import { loadLocalEnv, readConfig } from "./config.ts";
import { createDatabase } from "./db.ts";

loadLocalEnv();
const config = readConfig(process.env);

try {
  await mkdir(config.MEDIA_ROOT, { recursive: true, mode: 0o700 });
  const probe = await mkdtemp(resolve(config.MEDIA_ROOT, ".startup-"));
  await rmdir(probe);
} catch {
  throw new Error("Media directory is unavailable or not writable.");
}

const database = createDatabase(config.DATABASE_URL);
const server = createApp(database, config.APP_ORIGIN).listen(config.PORT, "0.0.0.0", () => {
  console.log(`StoryKeeper listening on port ${config.PORT}.`);
});

server.once("error", () => {
  console.error("Could not start the StoryKeeper HTTP server.");
  process.exitCode = 1;
});

function shutdown() {
  server.close(async (error) => {
    try {
      await database.$disconnect();
      if (error) throw error;
    } catch {
      console.error("StoryKeeper shutdown failed.");
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
