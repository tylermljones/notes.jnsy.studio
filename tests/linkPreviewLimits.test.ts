// A page chosen by a stranger must not be able to tie up the server: not by being slow to parse, nor slow to arrive.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { buildPreview, readBoardFeed, readMeta } from "../src/lib/linkPreview.ts";

test("awkward pages are read quickly", () => {
  const size = 150 * 1024;
  const pages = [
    "<meta ".repeat(size / 6),
    `<meta ${"a".repeat(size)}>`,
    "<title".repeat(size / 6),
    "<title>".repeat(size / 7),
  ];
  for (const page of pages) {
    const started = performance.now();
    readMeta(page, "https://example.com");
    readBoardFeed(page);
    assert.ok(performance.now() - started < 250, `${page.slice(0, 12)} took too long`);
  }
});

test("meta tags and titles are still read", () => {
  const meta = readMeta(`<html><TITLE lang="en">Fallback</TITLE><META property="og:image" content="/a.png"><meta name="og:site_name" content="A <b> site"`, "https://example.com/x");
  assert.equal(meta.title, "Fallback");
  assert.equal(meta.image, "https://example.com/a.png");
});

test("a page that trickles in is given up on", { timeout: 20_000 }, async () => {
  const timers: NodeJS.Timeout[] = [];
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html" });
    // Never silent for long, never finished.
    timers.push(setInterval(() => res.write("x"), 500));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  const real = http.request;
  // Public addresses only are allowed, so point the request at the local server underneath.
  mock.method(http, "request", (_url: URL, options: http.RequestOptions, cb: (res: http.IncomingMessage) => void) =>
    real({ ...options, lookup: undefined, host: "127.0.0.1", port, path: "/" }, cb),
  );
  try {
    const outcome = await Promise.race([
      buildPreview("http://example.com/").then(() => "read", () => "gave up"),
      new Promise<string>((r) => timers.push(setTimeout(() => r("still waiting"), 12_000))),
    ]);
    assert.equal(outcome, "gave up");
  } finally {
    mock.restoreAll();
    timers.forEach(clearInterval);
    server.closeAllConnections();
    server.close();
  }
});
