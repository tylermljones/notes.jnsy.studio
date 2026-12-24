import { test } from "node:test";
import assert from "node:assert/strict";
import { droppedLink } from "../src/lib/dropLink.ts";

const data = (values: Record<string, string>) => ({ getData: (type: string) => values[type] ?? "" });

test("takes the first web address from a dragged link", () => {
  assert.equal(droppedLink(data({ "text/uri-list": "# a comment\r\nhttps://nz.pinterest.com/pin/123/\r\nhttps://example.com" })), "https://nz.pinterest.com/pin/123/");
});

test("takes a web address dragged as plain text", () => {
  assert.equal(droppedLink(data({ "text/plain": " https://example.com/a " })), "https://example.com/a");
});

test("ignores anything that isn't a web address", () => {
  for (const values of [{}, { "text/uri-list": "file:///C:/cat.png" }, { "text/uri-list": "data:image/png;base64,AAAA" }, { "text/plain": "javascript:alert(1)" }, { "text/plain": "see example.com" }, { "text/plain": "https://a.com and more" }]) {
    assert.equal(droppedLink(data(values as Record<string, string>)), null);
  }
});
