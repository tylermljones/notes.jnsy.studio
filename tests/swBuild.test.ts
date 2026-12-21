import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore plain .mjs build script, deliberately untyped
import { buildServiceWorker } from "../scripts/swBuild.mjs";

const template = `const V = __VERSION__;\nconst FILES = __PRECACHE__;\n`;
const files = ["/_next/static/chunks/b.js", "/_next/static/chunks/a.js"];
const build = (over: { buildId?: string; files?: string[] } = {}): string =>
  buildServiceWorker({ template, buildId: "id1", files, ...over });

test("lists every file plus the fixed entries", () => {
  const out = build();
  for (const f of [...files, "/", "/manifest.webmanifest", "/icon.svg", "/sketch-recorder.worklet.js"]) {
    assert.ok(out.includes(JSON.stringify(f)), f);
  }
});

test("fixed entries come first, then sorted files", () => {
  const out = build();
  const list = JSON.parse(out.split("const FILES = ")[1].replace(/;\s*$/, ""));
  assert.deepEqual(list, [
    "/",
    "/manifest.webmanifest",
    "/icon.svg",
    "/sketch-recorder.worklet.js",
    "/_next/static/chunks/a.js",
    "/_next/static/chunks/b.js",
  ]);
});

test("same input gives identical text", () => {
  assert.equal(build(), build());
});

test("a changed file name or build id changes the version", () => {
  const version = (s: string) => s.match(/app-[0-9a-f]{12}/)![0];
  const base = version(build());
  assert.notEqual(base, version(build({ files: [files[0], "/_next/static/chunks/c.js"] })));
  assert.notEqual(base, version(build({ buildId: "id2" })));
});

test("input file order does not change the output", () => {
  assert.equal(build(), build({ files: [...files].reverse() }));
});

test("no placeholders are left", () => {
  const out = build();
  assert.ok(!out.includes("__VERSION__"));
  assert.ok(!out.includes("__PRECACHE__"));
});

test("the voice sketch recorder worklet is precached so recording works offline", () => {
  assert.ok(build({ files: [] }).includes('"/sketch-recorder.worklet.js"'));
});
