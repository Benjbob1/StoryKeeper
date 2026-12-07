import { createHash } from "node:crypto";
import cookieParser from "cookie-parser";
import type { Request, RequestHandler } from "express";
import type { PrismaClient } from "../generated/prisma/client.ts";
import { HttpError } from "./errors.ts";

export const sessionCookie = "sk_session";

const actorFields = { id: true, familyId: true, family: { select: { name: true } } } as const;
export const adminIdentityFields = { ...actorFields, email: true } as const;
export const deviceIdentityFields = { ...actorFields, name: true } as const;

type Actor = { id: string; familyId: string; family: { name: string } };

export function identity(role: "ADMIN" | "DEVICE", actor: Actor, displayName: string) {
  return { role, id: actor.id, familyId: actor.familyId, familyName: actor.family.name, displayName };
}

type AuthenticatedSession = { sessionId: string; identity: ReturnType<typeof identity> };

declare global {
  namespace Express {
    interface Request {
      auth?: AuthenticatedSession;
    }
  }
}

export const parseCookies = cookieParser();

export function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function requestTokenHash(request: Request) {
  const token: unknown = request.cookies?.[sessionCookie];
  return typeof token === "string" && /^[A-Za-z0-9_-]{43}$/.test(token) ? hashToken(token) : undefined;
}

function unauthenticated() {
  return new HttpError(401, "UNAUTHENTICATED", "A valid session is required.");
}

export function sessionMiddleware(database: PrismaClient): RequestHandler {
  return async (request, _response, next) => {
    const tokenHash = requestTokenHash(request);
    if (!tokenHash) throw unauthenticated();

    const session = await database.session.findUnique({
      where: { tokenHash, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        admin: { select: adminIdentityFields },
        device: { select: { ...deviceIdentityFields, revokedAt: true } },
      },
    });
    if (session?.admin && !session.device) {
      request.auth = { sessionId: session.id, identity: identity("ADMIN", session.admin, session.admin.email) };
    } else if (session?.device && !session.admin && session.device.revokedAt === null) {
      request.auth = { sessionId: session.id, identity: identity("DEVICE", session.device, session.device.name) };
    } else {
      throw unauthenticated();
    }
    next();
  };
}

export function authenticated(request: Request) {
  if (!request.auth) throw unauthenticated();
  return request.auth;
}

export const requireAdmin: RequestHandler = (request, _response, next) => {
  if (authenticated(request).identity.role !== "ADMIN") {
    throw new HttpError(403, "FORBIDDEN_ROLE", "Administrator access is required.");
  }
  next();
};
