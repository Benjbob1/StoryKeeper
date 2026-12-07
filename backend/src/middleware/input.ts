import express from "express";
import type { RequestHandler } from "express";
import { HttpError } from "./errors.ts";

export const parseJson = express.json({ limit: "64kb", inflate: false });

export const requireEmptyBody: RequestHandler = (request, _response, next) => {
  if (request.headers["transfer-encoding"] || Number(request.headers["content-length"] ?? 0) > 0) {
    throw new HttpError(400, "INVALID_INPUT", "Invalid request.");
  }
  next();
};
