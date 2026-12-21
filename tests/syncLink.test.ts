import { test } from "node:test";
import assert from "node:assert/strict";
import { newSyncKey, syncKeyFrom } from "../src/lib/live.ts";
import { joinKind, syncLinkFor } from "../src/lib/syncLink.ts";

test("the link built from a key reads back to the same key", () => {
  const key = newSyncKey();
  const link = syncLinkFor(key, { origin: "https://notes.example", pathname: "/" });
  assert.equal(link, `https://notes.example/#sync=${key}`);
  assert.equal(syncKeyFrom(new URL(link).hash), key);
});

test("joinKind tells joining, same key and a different key apart", () => {
  assert.equal(joinKind(null, "a"), "join");
  assert.equal(joinKind(undefined, "a"), "join");
  assert.equal(joinKind("a", "a"), "same");
  assert.equal(joinKind("a", "b"), "replace");
});

test("a pasted full link, a bare hash, or a link with spaces and a new line all give the key", () => {
  const key = newSyncKey();
  assert.equal(syncKeyFrom(`https://notes.example/#sync=${key}`), key);
  assert.equal(syncKeyFrom(`#sync=${key}`), key);
  assert.equal(syncKeyFrom(`  https://notes.example/#sync=${key}\n`.trim()), key);
});

test("things that aren't sync links give no key", () => {
  const key = newSyncKey();
  assert.equal(syncKeyFrom(""), null);
  assert.equal(syncKeyFrom("https://example.com"), null);
  assert.equal(syncKeyFrom(`https://notes.example/#live=${key}`), null);
  assert.equal(syncKeyFrom(`https://notes.example/#sync=${key.slice(0, 20)}`), null);
});
