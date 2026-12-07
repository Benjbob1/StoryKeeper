import { Router } from "express";
import type { CookieOptions, ErrorRequestHandler, RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import type { Options } from "express-rate-limit";
import { z } from "zod";
import type { readConfig } from "../../config.ts";
import type { PrismaClient } from "../../generated/prisma/client.ts";
import { HttpError } from "../../middleware/errors.ts";
import { parseJson, requireEmptyBody } from "../../middleware/input.ts";
import { authenticated, requestTokenHash, requireAdmin, sessionCookie } from "../../middleware/session.ts";
import { createLinkCode, login, pair } from "./service.ts";

const loginInput = z.strictObject({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  password: z.string().min(1).max(1024).refine((value) => value.trim().length > 0),
});

const pairInput = z.strictObject({
  code: z.string().length(8).regex(/^[0-9]{8}$/),
  name: z.string().trim().min(1).max(120).refine((value) => !value.includes("\0")).default("Tablet"),
});

function authLimit(limit: number, keyGenerator?: Options["keyGenerator"]) {
  return rateLimit({
    limit,
    windowMs: 15 * 60_000,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    keyGenerator,
    // The application deliberately uses the socket peer and ignores forwarded headers.
    validate: { xForwardedForHeader: false, forwardedHeader: false },
    handler: () => { throw new HttpError(429, "RATE_LIMITED", "Too many requests. Try again later."); },
  });
}

export function authRoutes(
  database: PrismaClient,
  config: Pick<ReturnType<typeof readConfig>, "APP_ORIGIN" | "PAIRING_SECRET">,
  requireSession: RequestHandler,
) {
  const router = Router();
  const cookie: CookieOptions = {
    path: "/api", httpOnly: true, sameSite: "lax", secure: config.APP_ORIGIN.startsWith("https://"),
  };
  const logout: RequestHandler = async (request, response) => {
    await database.session.deleteMany({ where: { id: authenticated(request).sessionId } });
    response.clearCookie(sessionCookie, cookie).status(204).end();
  };
  const clearStaleCookie: ErrorRequestHandler = (error: unknown, request, response, next) => {
    if (error instanceof HttpError && error.code === "UNAUTHENTICATED" && requestTokenHash(request)) {
      response.clearCookie(sessionCookie, cookie);
    }
    next(error);
  };

  router.post("/login", authLimit(10), parseJson, async (request, response) => {
    const { email, password } = loginInput.parse(request.body);
    const result = await login(database, email, password, requestTokenHash(request));
    response.cookie(sessionCookie, result.session.token, { ...cookie, expires: result.session.expiresAt });
    response.json({ data: result.identity });
  });

  router.post("/logout", requireSession, requireEmptyBody, logout, clearStaleCookie);

  router.get("/me", requireSession, (request, response) => {
    response.json({ data: authenticated(request).identity });
  });

  router.post("/link-codes", requireSession, requireAdmin, authLimit(10, (request) => authenticated(request).identity.id),
    requireEmptyBody, async (request, response) => {
      const { id, familyId } = authenticated(request).identity;
      const linkCode = await createLinkCode(database, config.PAIRING_SECRET, id, familyId);
      response.status(201).json({ data: linkCode });
    });

  router.post("/pair", authLimit(10), authLimit(100, () => "all-pairing-requests"), parseJson, async (request, response) => {
    const { code, name } = pairInput.parse(request.body);
    const result = await pair(database, config.PAIRING_SECRET, code, name, requestTokenHash(request));
    response.cookie(sessionCookie, result.session.token, { ...cookie, expires: result.session.expiresAt });
    response.status(201).json({ data: result.identity });
  });

  return router;
}
