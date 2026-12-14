import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createDatabase } from "../src/db.ts";

// None of these routes touch the database, so the client never connects.
const database = createDatabase("postgresql://unused:unused@127.0.0.1:1/unused");
const frontendDir = mkdtempSync(join(tmpdir(), "storykeeper-frontend-"));
mkdirSync(join(frontendDir, "admin"));
writeFileSync(join(frontendDir, "index.html"), "<p>start page</p>");
writeFileSync(join(frontendDir, "admin", "index.html"), "<p>admin page</p>");
writeFileSync(join(frontendDir, "404.html"), "<p>not found page</p>");
const config = { APP_ORIGIN: "http://localhost:3000", PAIRING_SECRET: "x".repeat(43), MEDIA_ROOT: join(frontendDir, "media") };
const app = createApp(database, config, undefined, frontendDir);

describe("static frontend", () => {
  it("serves the start page with a CSP that allows the export's inline scripts", async () => {
    const response = await request(app).get("/").expect(200);
    expect(response.text).toContain("start page");
    expect(response.headers["content-security-policy"]).toContain("script-src 'self' 'unsafe-inline'");
  });

  it("serves route folders with a trailing slash", async () => {
    await request(app).get("/admin").expect(301).expect("Location", "/admin/");
    expect((await request(app).get("/admin/").expect(200)).text).toContain("admin page");
  });

  it("answers unknown pages with the export's 404 page", async () => {
    expect((await request(app).get("/no-such-page").expect(404)).text).toContain("not found page");
  });

  it("keeps JSON errors for unknown API routes and non-GET requests", async () => {
    const api = await request(app).get("/api/no-such-route").expect(404);
    expect(api.body).toEqual({ error: { code: "NOT_FOUND", message: "Route not found." } });
    await request(app).get("/api").expect(404).expect("Content-Type", /json/);
    await request(app).post("/admin/").set("Origin", config.APP_ORIGIN).expect(404).expect("Content-Type", /json/);
  });

  it("does not serve files outside the export", async () => {
    await request(app).get("/..%2f..%2fpackage.json").expect(404);
  });
});

describe("API-only server", () => {
  it("returns JSON 404 for pages when no export is present", async () => {
    const apiOnly = createApp(database, config);
    await request(apiOnly).get("/").expect(404).expect("Content-Type", /json/);
  });
});
