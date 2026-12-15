import { defaultLocale, translate, type Locale } from "./i18n.ts";
import type { MessageKey } from "./messages/en.ts";

// Types mirror openapi.yaml components/schemas. Keep them in step with the contract.
export type Role = "ADMIN" | "DEVICE";
export interface Identity { role: Role; id: string; familyId: string; familyName: string; displayName: string }
export interface Category { id: string; name: string }
export interface Photo {
  id: string; title: string; description: string | null; memoryDate: string | null;
  categoryId: string | null; category: Category | null;
  imageUrl: string; thumbnailUrl: string; createdAt: string; updatedAt: string;
}
export interface FamilyMember {
  id: string; name: string; relationship: string; description: string | null;
  imageUrl: string; thumbnailUrl: string; createdAt: string; updatedAt: string;
}
export interface Song {
  id: string; title: string; artist: string | null; audioUrl: string;
  coverUrl: string | null; thumbnailUrl: string | null; createdAt: string; updatedAt: string;
}
export interface SlideshowSettings { displayDuration: number; autoplay: boolean; backgroundSongId: string | null }
export interface Slideshow { settings: SlideshowSettings; photos: Photo[] }
export interface Device { id: string; name: string; createdAt: string; revokedAt: string | null }
export interface LinkCode { code: string; expiresAt: string }

export class ApiError extends Error {
  readonly status: number; // 0 = network failure
  readonly code: string;
  readonly retryAfter: number | null;

  constructor(status: number, code: string, message: string, retryAfter: number | null = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

// Login, pairing and logout report their own 401s; every other 401 means the session is gone.
const sessionlessPaths = new Set(["/auth/login", "/auth/pair", "/auth/logout"]);

let onSignedOut: () => void = () => {};
let recovery: Promise<void> | null = null;

export function setSignedOutHandler(handler: () => void): void {
  onSignedOut = handler;
}

/** One bodyless logout for any number of concurrent 401s; 204 and 401 both mean signed out. */
export function recoverSession(): Promise<void> {
  recovery ??= fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" })
    .then(() => undefined, () => undefined) // a network failure still leaves private UI hidden
    .then(() => {
      recovery = null;
      onSignedOut();
    });
  return recovery;
}

type Body = { json: unknown } | { form: FormData };

export async function api<T>(path: string, method = "GET", body?: Body): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      credentials: "same-origin",
      headers: body && "json" in body ? { "Content-Type": "application/json" } : undefined,
      body: body ? ("json" in body ? JSON.stringify(body.json) : body.form) : undefined,
    });
  } catch {
    throw new ApiError(0, "NETWORK", "StoryKeeper can't be reached. Check the connection and try again.");
  }
  if (response.status === 204) return undefined as T;
  // Hosting layers can answer without JSON, so parse defensively.
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok && payload && typeof payload === "object" && "data" in payload) return payload.data as T;

  const error = (payload as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  const retry = Number(response.headers.get("Retry-After"));
  const failure = new ApiError(
    response.status,
    typeof error?.code === "string" ? error.code : `HTTP_${response.status}`,
    typeof error?.message === "string" ? error.message : `Request failed (HTTP ${response.status}).`,
    Number.isFinite(retry) && retry > 0 ? retry : null,
  );
  if (response.status === 401 && !sessionlessPaths.has(path)) await recoverSession();
  throw failure;
}

const apiMessages: Readonly<Record<string, MessageKey>> = {
  INVALID_INPUT: "invalidInput",
  UNAUTHENTICATED: "sessionRequired",
  FORBIDDEN_ROLE: "forbiddenRole",
  FORBIDDEN_ORIGIN: "forbiddenOrigin",
  NOT_FOUND: "unavailableItem",
  CATEGORY_CONFLICT: "categoryConflict",
  CONFLICT: "editConflict",
};

/** Render the error in the current locale, including when a language changes after a request. */
export function errorMessage(error: unknown, locale: Locale = defaultLocale): string {
  if (!(error instanceof ApiError)) return translate(locale, "genericError");
  if (error.status === 429) {
    const minutes = error.retryAfter ? Math.ceil(error.retryAfter / 60) : null;
    return minutes
      ? translate(locale, minutes === 1 ? "rateLimitOne" : "rateLimitOther", { minutes })
      : translate(locale, "rateLimit");
  }
  if (error.code === "INVALID_CREDENTIALS") return translate(locale, "wrongCredentials");
  if (error.code === "INVALID_LINK_CODE") return translate(locale, "invalidLinkCode");
  if (error.code === "UPLOAD_BUSY") return translate(locale, "uploadBusy");
  if (error.status === 0) return translate(locale, "networkError");
  if (error.status === 413) return translate(locale, "fileTooLarge");
  if (error.status === 415) return translate(locale, "unsupportedFile");
  if (error.status === 422) return translate(locale, "unprocessableFile");
  if (error.status >= 500) return translate(locale, "serverError");
  if (Object.hasOwn(apiMessages, error.code)) return locale === "en" ? error.message : translate(locale, apiMessages[error.code]);
  return translate(locale, "requestFailed", { status: error.status });
}
