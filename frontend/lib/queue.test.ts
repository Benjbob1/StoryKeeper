import assert from "node:assert/strict";
import { test } from "node:test";
import { runLimited } from "./queue.ts";

test("runs every task once with at most two in flight, past failures", async () => {
  let inFlight = 0;
  let peak = 0;
  const seen: number[] = [];
  await runLimited(5, 2, async (i) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(i);
    inFlight--;
    if (i === 1) throw new Error("bad file");
  });
  assert.equal(peak, 2);
  assert.deepEqual(seen.toSorted(), [0, 1, 2, 3, 4]);
});

test("does nothing for an empty selection", async () => {
  let calls = 0;
  await runLimited(0, 2, async () => { calls++; });
  assert.equal(calls, 0);
});
