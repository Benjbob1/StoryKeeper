import type { ErrorRequestHandler } from "express";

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

  console.error("Unexpected request failure.");
  response.status(500).json({ error: { code: "INTERNAL_ERROR", message: "Internal server error." } });
};
