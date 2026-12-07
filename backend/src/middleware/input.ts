import express from "express";
import type { RequestHandler } from "express";
import { z } from "zod";
import { HttpError } from "./errors.ts";

export const parseJson = express.json({ limit: "64kb", inflate: false });

export function textField(maxLength: number, nonempty = false) {
  const value = nonempty ? z.string().trim().min(1) : z.string();
  return value.refine((text) => text.isWellFormed() && !text.includes("\0") && [...text].length <= maxLength);
}

export const requireEmptyBody: RequestHandler = (request, _response, next) => {
  if (request.headers["transfer-encoding"] || Number(request.headers["content-length"] ?? 0) > 0) {
    throw new HttpError(400, "INVALID_INPUT", "Invalid request.");
  }
  next();
};
