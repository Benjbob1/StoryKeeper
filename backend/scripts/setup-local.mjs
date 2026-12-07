import { randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

const template = new URL("../.env.example", import.meta.url);
const target = new URL("../.env", import.meta.url);
const postgresPassword = randomBytes(24).toString("hex");
const credentials = {
  POSTGRES_PASSWORD: postgresPassword,
  DATABASE_URL: `postgresql://storykeeper:${postgresPassword}@127.0.0.1:5432/storykeeper`,
  TEST_DATABASE_URL: `postgresql://storykeeper:${postgresPassword}@127.0.0.1:5433/storykeeper_test`,
  PAIRING_SECRET: randomBytes(32).toString("base64url"),
  DEMO_ADMIN_PASSWORD: randomBytes(24).toString("hex"),
};

try {
  let contents = await readFile(template, "utf8");
  for (const [key, value] of Object.entries(credentials)) {
    const placeholder = new RegExp(`^${key}=(?=\\r?$)`, "m");
    if (!placeholder.test(contents)) throw new Error(`Expected an empty ${key} in backend/.env.example.`);
    contents = contents.replace(placeholder, `${key}=${value}`);
  }
  await writeFile(target, contents, { flag: "wx", mode: 0o600 });
  console.log("Created backend/.env for local development.");
} catch (error) {
  if (error?.code === "EEXIST") {
    console.log("backend/.env already exists. Kept the existing file.");
  } else {
    console.error(`Local setup failed: ${error.message}`);
    process.exitCode = 1;
  }
}
