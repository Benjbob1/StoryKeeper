import assert from "node:assert/strict";
import { test } from "node:test";
import { api, ApiError, errorMessage, setSignedOutHandler } from "./api.ts";

type Call = { url: string; method: string };

function stubFetch(handler: (url: string, method: string) => Response): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = async (input, init) => {
    const call = { url: String(input), method: init?.method ?? "GET" };
    calls.push(call);
    return handler(call.url, call.method);
  };
  return calls;
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

test("unwraps { data } and treats 204 as no body", async () => {
  stubFetch((url) => (url.endsWith("/devices/x") ? new Response(null, { status: 204 }) : json(200, { data: [1, 2] })));
  assert.deepEqual(await api<number[]>("/photos"), [1, 2]);
  assert.equal(await api("/devices/x", "DELETE"), undefined);
});

test("concurrent protected 401s send exactly one logout and sign out once", async () => {
  let signedOut = 0;
  setSignedOutHandler(() => signedOut++);
  const calls = stubFetch((url) =>
    url.endsWith("/auth/logout") ? json(401, { error: { code: "UNAUTHENTICATED", message: "x" } }) : json(401, { error: { code: "UNAUTHENTICATED", message: "Sign in" } }),
  );
  const results = await Promise.allSettled([api("/photos"), api("/family"), api("/music")]);
  assert.ok(results.every((r) => r.status === "rejected" && r.reason instanceof ApiError && r.reason.status === 401));
  assert.equal(calls.filter((c) => c.url === "/api/auth/logout" && c.method === "POST").length, 1);
  assert.equal(signedOut, 1);
});

test("login 401 is reported without session recovery", async () => {
  let signedOut = 0;
  setSignedOutHandler(() => signedOut++);
  const calls = stubFetch(() => json(401, { error: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } }));
  await assert.rejects(api("/auth/login", "POST", { json: {} }), (e) => e instanceof ApiError && e.code === "INVALID_CREDENTIALS");
  assert.equal(calls.length, 1);
  assert.equal(signedOut, 0);
});

test("non-JSON failures, network errors and rate limits become readable errors", async () => {
  stubFetch(() => new Response("<html>bad gateway</html>", { status: 502 }));
  await assert.rejects(api("/photos"), (e) => e instanceof ApiError && e.code === "HTTP_502");

  globalThis.fetch = async () => { throw new TypeError("offline"); };
  await assert.rejects(api("/photos"), (e) => e instanceof ApiError && e.status === 0);

  stubFetch(() => json(429, { error: { code: "RATE_LIMITED", message: "x" } }, { "Retry-After": "120" }));
  const limited = await api("/auth/login", "POST", { json: {} }).catch((e: unknown) => e);
  assert.equal(errorMessage(limited), "Too many attempts. Please wait 2 minutes and try again.");
});
