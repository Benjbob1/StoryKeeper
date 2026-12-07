import { z } from "zod";
import { databaseUrl, loadLocalEnv } from "../src/config.ts";
import { createDatabase } from "../src/db.ts";
import { LocalStorage } from "../src/storage/local.ts";
import { seedDemoPortraits } from "./demo-portraits.ts";
import { DemoPasswordError, seedDemo } from "./demo.ts";

loadLocalEnv();
const args = process.argv.slice(2);
const withPortraits = args.length === 1 && args[0] === "--family-portraits";
if (args.length && !withPortraits) throw new Error("Usage: prisma db seed [-- --family-portraits]");
const mediaRoot = withPortraits ? z.string().trim().min(1).safeParse(process.env.MEDIA_ROOT) : undefined;
if (mediaRoot && !mediaRoot.success) throw new Error("Set MEDIA_ROOT before seeding demo portraits.");
const seedConfig = z.object({
  DATABASE_URL: databaseUrl,
  DEMO_ADMIN_EMAIL: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  DEMO_ADMIN_PASSWORD: z.string().min(1).max(1024).refine((value) => value.trim().length > 0),
}).safeParse(process.env);

if (!seedConfig.success) {
  const keys = seedConfig.error.issues.map((issue) => issue.path.join("."));
  throw new Error(`Missing or invalid demo seed configuration (${keys.join(", ")}).`);
}

const { DATABASE_URL, DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD } = seedConfig.data;
const database = createDatabase(DATABASE_URL);
const familyId = "3ed01275-ac4d-441e-ab80-bd019dabcfdb";
try {
  await seedDemo(database, familyId, DEMO_ADMIN_EMAIL, DEMO_ADMIN_PASSWORD);
  if (mediaRoot?.success) await seedDemoPortraits(database, new LocalStorage(mediaRoot.data), familyId);
  console.log("Demo seed complete.");
} catch (error) {
  console.error(error instanceof DemoPasswordError
    ? error.message
    : "Demo seed failed. Check migrations and use an email reserved for the demo family.");
  process.exitCode = 1;
} finally {
  await database.$disconnect();
}
