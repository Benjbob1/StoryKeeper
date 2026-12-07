import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify, parseEnv } from "node:util";
import { expect, test } from "vitest";

const run = promisify(execFile);

test("generates local credentials and preserves existing environment configuration", async () => {
  const directory = await mkdtemp(join(tmpdir(), "storykeeper-local-setup-"));
  try {
    const scripts = join(directory, "scripts");
    const envFile = join(directory, ".env");
    const script = join(scripts, "setup-local.mjs");
    await mkdir(scripts);
    await cp(new URL("../.env.example", import.meta.url), join(directory, ".env.example"));
    await cp(new URL("../scripts/setup-local.mjs", import.meta.url), script);

    const results = await Promise.all([
      run(process.execPath, [script], { cwd: scripts }),
      run(process.execPath, [script], { cwd: scripts }),
    ]);
    expect(results.map(({ stdout }) => stdout.trim()).sort()).toEqual([
      "Created backend/.env for local development.",
      "backend/.env already exists. Kept the existing file.",
    ]);
    const env = parseEnv(await readFile(envFile, "utf8"));
    expect(env.POSTGRES_PASSWORD).toMatch(/^[a-f0-9]{48}$/);
    expect(env.DATABASE_URL).toBe(`postgresql://storykeeper:${env.POSTGRES_PASSWORD}@127.0.0.1:5432/storykeeper`);
    expect(env.TEST_DATABASE_URL).toBe(`postgresql://storykeeper:${env.POSTGRES_PASSWORD}@127.0.0.1:5433/storykeeper_test`);
    expect(env.PAIRING_SECRET).toMatch(/^[\w-]{43}$/);
    expect(env.DEMO_ADMIN_PASSWORD).toMatch(/^[a-f0-9]{48}$/);
    expect(env.APP_ORIGIN).toBe("http://localhost:3000");

    const existing = "# Local override\r\nAPP_ORIGIN=http://localhost:5173\r\n";
    await writeFile(envFile, existing);
    await run(process.execPath, [script], { cwd: scripts });
    expect(await readFile(envFile, "utf8")).toBe(existing);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
