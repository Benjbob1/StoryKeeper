import type { ErrorRequestHandler } from "express";
import { ZodError } from "zod";

const invalidBodyTypes = new Set([
  "entity.parse.failed", "entity.too.large", "request.size.invalid", "charset.unsupported", "encoding.unsupported",
]);

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

export const handleError: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (response.headersSent) {
    next(new Error("Response failed."));
    return;
  }

  if (error instanceof HttpError) {
    response.status(error.status).json({ error: { code: error.code, message: error.message } });
    return;
  }

  if (error instanceof ZodError || (
    error && typeof error === "object" && "type" in error &&
    typeof error.type === "string" && invalidBodyTypes.has(error.type)
  )) {
    response.status(400).json({ error: { code: "INVALID_INPUT", message: "Invalid request." } });
    return;
  }

  console.error("Unexpected request failure.");
  response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Internal server error." } });
};
