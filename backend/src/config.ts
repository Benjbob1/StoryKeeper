import { existsSync } from "node:fs";
import { z } from "zod";

export function loadLocalEnv() {
  if (existsSync(".env")) {
    process.loadEnvFile(".env");
  }
}

export const databaseUrl = z.url({ protocol: /^postgres(?:ql)?$/, hostname: /.+/ });
export const pairingCode = z.string().length(8).regex(/^[0-9]{8}$/);

const origin = z.url({ protocol: /^https?$/ }).refine((value) => {
  return URL.canParse(value) && new URL(value).origin === value;
});

const pairingSecret = z.string().regex(/^[A-Za-z0-9_-]+$/).refine((value) => {
  const bytes = Buffer.from(value, "base64url");
  return bytes.length >= 32 && bytes.toString("base64url") === value;
});

const configSchema = z.object({
  DATABASE_URL: databaseUrl,
  APP_ORIGIN: origin,
  NODE_ENV: z.enum(["development", "test", "production"]),
  PORT: z.string().regex(/^\d+$/).transform(Number).pipe(z.int().min(1).max(65535)).default(3000),
  MEDIA_ROOT: z.string().trim().min(1),
  PAIRING_SECRET: pairingSecret,
  DEMO_PAIRING_CODE: z.preprocess((value) => value === "" ? undefined : value, pairingCode.optional()),
  DEMO_FAMILY_ID: z.preprocess((value) => value === "" ? undefined : value, z.uuid().optional()),
}).refine((config) => {
  if (config.NODE_ENV !== "production" || !URL.canParse(config.APP_ORIGIN)) return true;
  const url = new URL(config.APP_ORIGIN);
  return url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}, {
  path: ["APP_ORIGIN"],
}).superRefine(({ DEMO_PAIRING_CODE, DEMO_FAMILY_ID }, context) => {
  if (Boolean(DEMO_PAIRING_CODE) !== Boolean(DEMO_FAMILY_ID)) {
    context.addIssue({
      code: "custom",
      path: [DEMO_PAIRING_CODE ? "DEMO_FAMILY_ID" : "DEMO_PAIRING_CODE"],
      message: "Demo pairing requires both settings.",
    });
  }
}).transform(({ DEMO_PAIRING_CODE, DEMO_FAMILY_ID, ...config }) => {
  return {
    ...config,
    ...(DEMO_PAIRING_CODE && DEMO_FAMILY_ID && { demoPairing: { code: DEMO_PAIRING_CODE, familyId: DEMO_FAMILY_ID } }),
  };
});

export function readConfig(environment: NodeJS.ProcessEnv) {
  const result = configSchema.safeParse(environment);
  if (!result.success) {
    const keys = new Set(result.error.issues.map((issue) => issue.path.join(".")));
    throw new Error(`Missing or invalid backend configuration (${[...keys].join(", ")}).`);
  }
  return result.data;
}
