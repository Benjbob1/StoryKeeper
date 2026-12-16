import express from "express";
import helmet from "helmet";
import type { readConfig } from "./config.ts";
import type { PrismaClient } from "./generated/prisma/client.ts";
import { handleError, HttpError } from "./middleware/errors.ts";
import { parseCookies, sessionMiddleware } from "./middleware/session.ts";
import { authRoutes } from "./modules/auth/routes.ts";
import { categoryRoutes } from "./modules/categories/routes.ts";
import { deviceRoutes } from "./modules/devices/routes.ts";
import { familyRoutes } from "./modules/family/routes.ts";
import { musicRoutes } from "./modules/music/routes.ts";
import { photoRoutes } from "./modules/photos/routes.ts";
import { slideshowRoutes } from "./modules/slideshow/routes.ts";
import { LocalStorage } from "./storage/local.ts";

export function createApp(
  database: PrismaClient,
  config: Pick<ReturnType<typeof readConfig>, "APP_ORIGIN" | "PAIRING_SECRET" | "MEDIA_ROOT" | "demoPairing">,
  storage = new LocalStorage(config.MEDIA_ROOT),
  frontendDir?: string,
) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", false);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        // shortcut: the Next.js static export bootstraps with inline scripts and has no per-request nonce; switch to hashes if the export starts emitting them.
        "script-src": ["'self'", "'unsafe-inline'"],
        // blob: shows a chosen portrait before upload.
        "img-src": ["'self'", "data:", "blob:"],
      },
    },
  }));

  app.use("/api", (request, _response, next) => {
    const safe = ["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (!safe && request.get("Origin") !== config.APP_ORIGIN) {
      throw new HttpError(403, "FORBIDDEN_ORIGIN", "Request origin is forbidden.");
    }
    next();
  });

  app.use("/api", parseCookies);
  app.use(["/api/auth", "/api/devices"], (_request, response, next) => {
    response.set("Cache-Control", "no-store");
    next();
  });
  const requireSession = sessionMiddleware(database);
  app.use("/api/auth", authRoutes(database, config, requireSession));
  app.use("/api/devices", deviceRoutes(database, requireSession));
  app.use(["/api/photos", "/api/categories", "/api/family", "/api/music", "/api/slideshow"], (_request, response, next) => {
    response.set("Cache-Control", "private, no-store");
    next();
  });
  app.use("/api/photos", photoRoutes(database, storage, requireSession));
  app.use("/api/categories", categoryRoutes(database, requireSession));
  app.use("/api/family", familyRoutes(database, storage, requireSession));
  app.use("/api/music", musicRoutes(database, storage, requireSession));
  app.use("/api/slideshow", slideshowRoutes(database, requireSession));

  app.get("/api/health", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    try {
      await database.$queryRaw`SELECT 1`;
    } catch {
      throw new HttpError(503, "DATABASE_UNAVAILABLE", "Database unavailable.");
    }
    response.json({ data: { status: "ok" } });
  });

  if (frontendDir) {
    // The static export after the API: /api paths never reach it, so unknown API routes still get JSON 404s.
    const isApi = (path: string) => path === "/api" || path.startsWith("/api/");
    const serve = express.static(frontendDir, { index: "index.html", redirect: true });
    app.use((request, response, next) => (isApi(request.path) ? next() : serve(request, response, next)));
    app.use((request, response, next) => {
      if (isApi(request.path) || !["GET", "HEAD"].includes(request.method)) return next();
      response.status(404).sendFile("404.html", { root: frontendDir }, (error) => error && next());
    });
  }

  app.use(() => {
    throw new HttpError(404, "NOT_FOUND", "Route not found.");
  });
  app.use(handleError);
  return app;
}
