import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createApp } from "./app.ts";
import { loadLocalEnv, readConfig } from "./config.ts";
import { createDatabase } from "./db.ts";
import { linkCodeLifetime, validateDemoPairing } from "./modules/auth/service.ts";
import { LocalStorage } from "./storage/local.ts";

loadLocalEnv();
const config = readConfig(process.env);
const storage = new LocalStorage(config.MEDIA_ROOT);

try {
  await storage.initialize();
} catch {
  throw new Error("Media directory is unavailable or not writable.");
}

// The combined Docker image copies the Next.js static export here; without it the server is API-only.
const frontendDir = resolve("public");
const database = createDatabase(config.DATABASE_URL);
await validateDemoPairing(database, config);
const server = createApp(database, config, storage, existsSync(resolve(frontendDir, "index.html")) ? frontendDir : undefined).listen(config.PORT, "0.0.0.0", () => {
  console.log(`StoryKeeper listening on port ${config.PORT}.`);
});

// Retain consumed codes until expiry so their digits cannot be reissued during their original validity window.
const cleanup = setInterval(() => {
  const now = new Date();
  void database.$transaction([
    database.linkCode.deleteMany({ where: { expiresAt: { lte: now } } }),
    database.session.deleteMany({ where: { expiresAt: { lte: now } } }),
  ]).catch(() => console.error("Authentication cleanup failed."));
}, linkCodeLifetime).unref();

server.once("error", () => {
  console.error("Could not start the StoryKeeper HTTP server.");
  process.exitCode = 1;
});

function shutdown() {
  clearInterval(cleanup);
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
