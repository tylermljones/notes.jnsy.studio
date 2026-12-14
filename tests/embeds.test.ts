import { test } from "node:test";
import assert from "node:assert/strict";
import { bandcampPlayer, embedFor } from "../src/lib/embeds.ts";

test("YouTube links in every common shape become a privacy-friendly player", () => {
  for (const url of [
    "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    "https://youtu.be/dQw4w9WgXcQ",
    "https://m.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1",
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
    "https://www.youtube.com/embed/dQw4w9WgXcQ",
  ]) {
    assert.equal(embedFor(url)?.src, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ", url);
  }
  assert.equal(embedFor("https://youtu.be/dQw4w9WgXcQ?t=1m30s")?.src, "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90");
  assert.equal(embedFor("https://www.youtube.com/watch?v=short"), null);
  assert.equal(embedFor("https://www.youtube.com/feed/subscriptions"), null);
});

test("Vimeo, including unlisted videos", () => {
  assert.equal(embedFor("https://vimeo.com/123456789")?.src, "https://player.vimeo.com/video/123456789");
  assert.equal(embedFor("https://vimeo.com/123456789/abcdef1234")?.src, "https://player.vimeo.com/video/123456789?h=abcdef1234");
  assert.equal(embedFor("https://vimeo.com/channels/staffpicks"), null);
});

test("Spotify tracks are short players, albums and playlists tall ones", () => {
  const track = embedFor("https://open.spotify.com/intl-nz/track/4uLU6hMCjMI75M1A2tKUQC?si=abc");
  assert.equal(track?.src, "https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(track?.height, 152);
  assert.equal(embedFor("https://open.spotify.com/album/1DFixLWuPkv3KT3TnV35m3")?.height, 352);
  assert.equal(embedFor("https://open.spotify.com/user/someone"), null);
});

test("SoundCloud tracks and sets, not profiles or site pages", () => {
  const track = embedFor("https://soundcloud.com/artist-name/track-name?si=1");
  assert.ok(track?.src.startsWith("https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fartist-name%2Ftrack-name&"));
  assert.equal(track?.height, 166);
  assert.equal(embedFor("https://soundcloud.com/artist-name/sets/my-set")?.height, 300);
  assert.equal(embedFor("https://soundcloud.com/artist-name"), null);
  assert.equal(embedFor("https://soundcloud.com/discover/sets"), null);
});

test("Figma files and prototypes", () => {
  const f = embedFor("https://www.figma.com/design/AbC123/My-file?node-id=1-2");
  assert.ok(f?.src.startsWith("https://www.figma.com/embed?embed_host=share&url="));
  assert.ok(f?.src.includes(encodeURIComponent("https://www.figma.com/design/AbC123/My-file?node-id=1-2")));
  assert.equal(f?.action, "View");
  assert.equal(embedFor("https://www.figma.com/community"), null);
});

test("Bandcamp only accepts the exact player address Bandcamp hands out", () => {
  const good = "https://bandcamp.com/EmbeddedPlayer/album=1234567890/size=large/bgcol=ffffff/linkcol=0687f5/tracklist=false/artwork=small/transparent=true/";
  assert.equal(bandcampPlayer(good)?.provider, "bandcamp");
  assert.equal(embedFor("https://someartist.bandcamp.com/album/x", good)?.src, "https://bandcamp.com/EmbeddedPlayer/album=1234567890/size=large/bgcol=ffffff/linkcol=0687f5/tracklist=false/artwork=small/transparent=true/");
  // A custom domain still works because the player address comes from the page.
  assert.equal(embedFor("https://music.example.com/album/x", good)?.provider, "bandcamp");
  for (const bad of [
    "https://evil.com/EmbeddedPlayer/album=1/",
    "http://bandcamp.com/EmbeddedPlayer/album=1/",
    "https://bandcamp.com.evil.com/EmbeddedPlayer/album=1/",
    "https://bandcamp.com/somethingelse",
    "https://bandcamp.com/EmbeddedPlayer/album=1/../../x",
    "javascript:alert(1)",
  ]) {
    assert.equal(bandcampPlayer(bad), null, bad);
  }
  assert.equal(embedFor("https://someartist.bandcamp.com/album/x"), null);
});

test("other sites and look-alike hosts get no player", () => {
  for (const url of ["https://example.com/watch?v=dQw4w9WgXcQ", "https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ", "https://evil.com/youtu.be/dQw4w9WgXcQ", "javascript:alert(1)", "", undefined]) {
    assert.equal(embedFor(url), null, String(url));
  }
});
