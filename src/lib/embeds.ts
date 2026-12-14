// Turns a pasted link into a player we are willing to show inside the journal.
// Pure functions, no browser APIs, so it runs in Node tests.
//
// Only a short list of services is allowed, and every player address is built here (or checked here),
// never taken as-is from a link or a backup file. Keep the hosts in step with `frame-src` in next.config.ts.

export type EmbedProvider = "youtube" | "vimeo" | "spotify" | "soundcloud" | "bandcamp" | "figma";

export type Embed = {
  provider: EmbedProvider;
  /** The address the player loads from. */
  src: string;
  /** Height in pixels for a fixed-height player, or null to use a 16:9 box. */
  height: number | null;
  /** What the play button says. */
  action: "Play" | "View";
};

/** The player hosts we allow, for `frame-src`. */
export const EMBED_HOSTS = [
  "https://www.youtube-nocookie.com",
  "https://player.vimeo.com",
  "https://open.spotify.com",
  "https://w.soundcloud.com",
  "https://www.figma.com",
  "https://bandcamp.com",
];

const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, "");
const parse = (s: string) => {
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
};

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

function youtube(u: URL): Embed | null {
  const h = host(u);
  let id: string | null = null;
  if (h === "youtu.be") id = u.pathname.split("/")[1] ?? null;
  else if (h === "youtube.com" || h === "m.youtube.com" || h === "music.youtube.com") {
    const parts = u.pathname.split("/").filter(Boolean);
    if (parts[0] === "watch") id = u.searchParams.get("v");
    else if (["embed", "shorts", "live", "v"].includes(parts[0])) id = parts[1] ?? null;
  }
  if (!id || !YOUTUBE_ID.test(id)) return null;
  // Keep a start time if the link had one (?t=90 or ?t=1m30s).
  const t = u.searchParams.get("t") ?? u.searchParams.get("start");
  const m = t?.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
  const start = m && t ? Number(m[1] ?? 0) * 3600 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0) : 0;
  const query = start > 0 ? `?start=${start}` : "";
  return { provider: "youtube", src: `https://www.youtube-nocookie.com/embed/${id}${query}`, height: null, action: "Play" };
}

function vimeo(u: URL): Embed | null {
  if (host(u) !== "vimeo.com" && host(u) !== "player.vimeo.com") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  // vimeo.com/123456789, vimeo.com/123456789/abcdef1234 (unlisted), player.vimeo.com/video/123456789
  const i = parts.findIndex((p) => /^\d{5,}$/.test(p));
  if (i < 0) return null;
  const hash = parts[i + 1] && /^[a-f0-9]{6,}$/i.test(parts[i + 1]) ? parts[i + 1] : u.searchParams.get("h");
  const query = hash && /^[a-f0-9]{6,}$/i.test(hash) ? `?h=${hash}` : "";
  return { provider: "vimeo", src: `https://player.vimeo.com/video/${parts[i]}${query}`, height: null, action: "Play" };
}

const SPOTIFY_KINDS = ["track", "album", "playlist", "episode", "show", "artist"];

function spotify(u: URL): Embed | null {
  if (host(u) !== "open.spotify.com") return null;
  // Links can start with a language such as /intl-nz/track/...
  const parts = u.pathname.split("/").filter(Boolean).filter((p) => !p.startsWith("intl-"));
  const kind = parts[0];
  const id = parts[1];
  if (!SPOTIFY_KINDS.includes(kind) || !id || !/^[A-Za-z0-9]{10,30}$/.test(id)) return null;
  return {
    provider: "spotify",
    src: `https://open.spotify.com/embed/${kind}/${id}`,
    height: kind === "track" || kind === "episode" ? 152 : 352,
    action: "Play",
  };
}

function soundcloud(u: URL): Embed | null {
  if (host(u) !== "soundcloud.com") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  // soundcloud.com/artist/track or soundcloud.com/artist/sets/name. The bare profile and site pages aren't playable.
  if (parts.length < 2 || ["discover", "stream", "you", "search", "charts"].includes(parts[0])) return null;
  const clean = `https://soundcloud.com/${parts.map(encodeURIComponent).join("/")}`;
  const set = parts[1] === "sets";
  return {
    provider: "soundcloud",
    src: `https://w.soundcloud.com/player/?url=${encodeURIComponent(clean)}&color=%23888888&show_comments=false&show_teaser=false&visual=false`,
    height: set ? 300 : 166,
    action: "Play",
  };
}

function figma(u: URL): Embed | null {
  if (host(u) !== "figma.com") return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (!["file", "design", "proto", "board", "slides", "deck"].includes(parts[0]) || !parts[1]) return null;
  const clean = `https://www.figma.com${u.pathname}${u.search}`;
  return { provider: "figma", src: `https://www.figma.com/embed?embed_host=share&url=${encodeURIComponent(clean)}`, height: null, action: "View" };
}

/** A Bandcamp player address, only if it is exactly the kind Bandcamp hands out. */
export function bandcampPlayer(src: string | undefined): Embed | null {
  const u = src ? parse(src) : null;
  if (!u || u.protocol !== "https:" || u.hostname !== "bandcamp.com") return null;
  if (!/^\/EmbeddedPlayer\/(album|track)=\d+(\/[A-Za-z0-9=_.%-]+)*\/?$/.test(u.pathname)) return null;
  return { provider: "bandcamp", src: `https://bandcamp.com${u.pathname}`, height: 120, action: "Play" };
}

/**
 * The player for a link, or null if it isn't one of the services we embed.
 * `bandcampSrc` is the player address found on a Bandcamp page; the link alone doesn't contain it.
 */
export function embedFor(url: string | undefined, bandcampSrc?: string): Embed | null {
  const u = url ? parse(url) : null;
  if (!u) return null;
  if (host(u).endsWith("bandcamp.com") || bandcampSrc) {
    const b = bandcampPlayer(bandcampSrc);
    if (b) return b;
  }
  return youtube(u) ?? vimeo(u) ?? spotify(u) ?? soundcloud(u) ?? figma(u);
}
