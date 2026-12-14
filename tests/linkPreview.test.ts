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

test("Pinterest board links turn into a feed address, and pins and other pages do not", async () => {
  const { pinterestBoardFeed } = await import("../src/lib/linkPreview.ts");
  assert.equal(pinterestBoardFeed("https://nz.pinterest.com/taste-brain/taste-brain/"), "https://www.pinterest.com/taste-brain/taste-brain.rss");
  assert.equal(pinterestBoardFeed("https://www.pinterest.com/user/my-board"), "https://www.pinterest.com/user/my-board.rss");
  assert.equal(pinterestBoardFeed("https://www.pinterest.co.uk/user/board/?x=1"), "https://www.pinterest.com/user/board.rss");
  for (const bad of [
    "https://www.pinterest.com/pin/12345/",
    "https://www.pinterest.com/ideas/dogs/123/",
    "https://www.pinterest.com/user/",
    "https://www.pinterest.com/user/board/section/",
    "https://evilpinterest.com/user/board/",
    "https://pinterest.com.evil.com/user/board/",
    "https://example.com/user/board/",
    "not a url",
  ]) {
    assert.equal(pinterestBoardFeed(bad), null, bad);
  }
});

test("a board feed gives its name and only Pinterest's own pictures, at the larger size", async () => {
  const { readBoardFeed } = await import("../src/lib/linkPreview.ts");
  const xml = `<?xml version="1.0"?><rss><channel><title>Official &amp; news</title>
    <item><title>One</title><description>&lt;a href=&quot;https://x&quot;&gt;&lt;img src=&quot;https://i.pinimg.com/236x/32/68/65/aa.jpg&quot;&gt;&lt;/a&gt;One</description></item>
    <item><title>Two</title><description>&lt;img src=&quot;https://i.pinimg.com/236x/11/22/33/bb.png&quot;&gt;</description></item>
    <item><title>Dupe</title><description>&lt;img src=&quot;https://i.pinimg.com/236x/32/68/65/aa.jpg&quot;&gt;</description></item>
    <item><title>Elsewhere</title><description>&lt;img src=&quot;https://evil.com/236x/a.jpg&quot;&gt;</description></item>
  </channel></rss>`;
  const board = readBoardFeed(xml);
  assert.equal(board.title, "Official & news");
  assert.deepEqual(board.images, ["https://i.pinimg.com/474x/32/68/65/aa.jpg", "https://i.pinimg.com/474x/11/22/33/bb.png"]);
});

test("readMeta reads a board's pin count", () => {
  assert.equal(readMeta(`<meta content="50" name="pinterestapp:pins" property="pinterestapp:pins"/>`, "https://x.com/").pins, 50);
  assert.equal(readMeta(`<meta content="lots" name="pinterestapp:pins"/>`, "https://x.com/").pins, undefined);
});
