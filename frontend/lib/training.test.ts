import assert from "node:assert/strict";
import { test } from "node:test";
import { memoryMonth } from "./format.ts";
import { makeQuestion } from "./training.ts";

const member = (id: string, name: string) => ({ id, name });

test("needs four distinct names, ignoring case and spacing duplicates", () => {
  assert.equal(makeQuestion([member("1", "Ada"), member("2", "ada "), member("3", "Ben"), member("4", "Clara")]), null);
  assert.equal(makeQuestion([]), null);
});

test("offers four distinct names including the answer, many times over", () => {
  const family = [member("1", "Ada"), member("2", "Ben"), member("3", "Clara"), member("4", "David"), member("5", "Ada"), member("6", "Eve")];
  for (let run = 0; run < 200; run++) {
    const question = makeQuestion(family, "2");
    assert.ok(question);
    assert.equal(question.choices.length, 4);
    assert.equal(new Set(question.choices).size, 4);
    assert.ok(question.choices.includes(question.answer.name));
    assert.notEqual(question.answer.id, "2");
  }
});

test("memoryMonth keeps date-only values stable", () => {
  assert.equal(memoryMonth("1972-06-01"), "June 1972");
  assert.equal(memoryMonth("2019-12-31"), "December 2019");
  assert.equal(memoryMonth("2019-12-31", "de"), "Dezember 2019");
  assert.equal(memoryMonth(null), null);
});
