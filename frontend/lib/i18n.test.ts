import assert from "node:assert/strict";
import { test } from "node:test";
import { isLocale, translate } from "./i18n.ts";
import { de } from "./messages/de.ts";
import { en } from "./messages/en.ts";

test("both dictionaries cover the same messages and interpolation placeholders", () => {
  assert.deepEqual(Object.keys(de).sort(), Object.keys(en).sort());
  for (const key of Object.keys(en) as (keyof typeof en)[]) {
    assert.ok(de[key].trim(), key);
    const placeholders = (message: string) => [...message.matchAll(/\{\w+\}/g)].map(([token]) => token).sort();
    assert.deepEqual(placeholders(de[key]), placeholders(en[key]), key);
  }
});

test("supported locales are explicit and a translation preserves interpolated user content", () => {
  for (const locale of ["en", "de"]) assert.equal(isLocale(locale), true);
  for (const locale of [null, "", "fr", "DE", "de-DE"]) assert.equal(isLocale(locale), false);
  assert.equal(translate("de", "portraitOf", { name: "Jo {name}" }), "Foto von Jo {name}");
  assert.equal(translate("en", "portraitOf", { name: "Jo {name}" }), "Portrait of Jo {name}");
});
