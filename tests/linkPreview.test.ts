import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeEntities, isPublicAddress, readMeta } from "../src/lib/linkPreview.ts";

test("private, local and reserved addresses are refused", () => {
  for (const ip of [
    "127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "64:ff9b::a00:1", "2002:c0a8:101::1", "2001:db8::1",
    "not an address", "",
  ]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
});

test("ordinary public addresses are allowed", () => {
  for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "192.169.0.1", "2606:4700:4700::1111", "2001:4860:4860::8888", "::ffff:8.8.8.8"]) {
    assert.equal(isPublicAddress(ip), true, ip);
  }
});

test("readMeta picks the title, site, picture and Bandcamp player", () => {
  const html = `<html><head><title>Fallback &amp; co</title>
    <meta property="og:title" content="A &quot;great&quot; poster">
    <meta content='Pinterest' property='og:site_name'>
    <meta property="og:image" content="/img/a.jpg?x=1&amp;y=2">
    <meta property="og:video" content="https://bandcamp.com/EmbeddedPlayer/album=9/size=large/">
    <meta property="og:title" content="Second one is ignored"></head></html>`;
  const m = readMeta(html, "https://example.com/pin/1");
  assert.equal(m.title, 'A "great" poster');
  assert.equal(m.site, "Pinterest");
  assert.equal(m.image, "https://example.com/img/a.jpg?x=1&y=2");
  assert.equal(m.bandcamp, "https://bandcamp.com/EmbeddedPlayer/album=9/size=large/");
});

test("readMeta falls back to the page title and ignores unsafe or foreign video addresses", () => {
  const m = readMeta(`<title> Hello\n world </title><meta property="og:image" content="javascript:alert(1)"><meta property="og:video" content="https://evil.com/EmbeddedPlayer/album=9">`, "https://example.com/");
  assert.equal(m.title, "Hello world");
  assert.equal(m.image, undefined);
  assert.equal(m.bandcamp, undefined);
});

test("decodeEntities handles named and numeric entities and leaves unknown ones", () => {
  assert.equal(decodeEntities("a &amp; b &#39;c&#39; &#x41; &unknown;"), "a & b 'c' A &unknown;");
});
