import express from "express";
import helmet from "helmet";
import type { PrismaClient } from "./generated/prisma/client.ts";
import { handleError, HttpError } from "./middleware/errors.ts";

export function createApp(database: Pick<PrismaClient, "$queryRaw">, appOrigin: string) {
  const app = express();
  app.disable("x-powered-by");
  app.use(helmet());

  app.use("/api", (request, _response, next) => {
    const safe = ["GET", "HEAD", "OPTIONS"].includes(request.method);
    if (!safe && request.get("Origin") !== appOrigin) {
      throw new HttpError(403, "FORBIDDEN_ORIGIN", "Request origin is forbidden.");
    }
    next();
  });

  app.get("/api/health", async (_request, response) => {
    response.set("Cache-Control", "no-store");
    try {
      await database.$queryRaw`SELECT 1`;
    } catch {
      throw new HttpError(503, "DATABASE_UNAVAILABLE", "Database unavailable.");
    }
    response.json({ data: { status: "ok" } });
  });

  app.use(() => {
    throw new HttpError(404, "NOT_FOUND", "Route not found.");
  });
  app.use(handleError);
  return app;
}
