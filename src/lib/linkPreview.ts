// Fetches a web page's title and preview picture for the journal's link cards. Runs on the server only.
//
// The route that uses this fetches whatever address it is given, so the main danger is being used to reach
// things inside our own network (SSRF). Defences, in order: http(s) on the normal ports only, no logins in the
// address, every address the name resolves to must be a public one (checked at connection time, so a name can't
// change its answer between the check and the connection), redirects are followed by hand and re-checked, and
// time and size are capped. Nothing fetched is ever run or trusted: we only read a few meta tags.

import { lookup as dnsLookup } from "node:dns";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { embedFor } from "./embeds.ts";

export type LinkPreviewData = {
  title?: string;
  site?: string;
  /** A Bandcamp player address found on the page. Checked again by `bandcampPlayer` before use. */
  bandcamp?: string;
  /** The page's preview picture, base64. */
  image?: { type: string; data: string };
  /** Pinterest boards only: the pictures of a few recent pins, to build a collage from. */
  images?: { type: string; data: string }[];
  /** Pinterest boards only: how many pins the board has. */
  pins?: number;
};

// Pinterest puts its preview tags about 1.4 MB into the page, so read generously. Still capped, and the 6 second limit applies.
const PAGE_BYTES = 2.5 * 1024 * 1024;
const IMAGE_BYTES = 1_500_000;
const TIMEOUT_MS = 6000;
const MAX_REDIRECTS = 4;
export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];

// ---- Which addresses are public ----

function v4Parts(ip: string): number[] | null {
  const p = ip.split(".").map(Number);
  return p.length === 4 && p.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? p : null;
}

function publicV4(ip: string): boolean {
  const p = v4Parts(ip);
  if (!p) return false;
  const [a, b, c] = p;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
  if (a === 100 && b >= 64 && b <= 127) return false; // shared address space
  if (a === 169 && b === 254) return false; // link-local, including cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false;
  if (a === 192 && b === 168) return false;
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false;
  if (a === 198 && (b === 18 || b === 19)) return false;
  if ((a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113)) return false;
  return true;
}

/** An IPv6 address as eight 16-bit groups, or null if it isn't one. */
function v6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase();
  if (text.includes("%")) text = text.slice(0, text.indexOf("%"));
  // A dotted ending (::ffff:1.2.3.4) is two groups.
  const dotted = text.match(/^(.*:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const v4 = v4Parts(dotted[2]);
    if (!v4) return null;
    text = `${dotted[1]}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const tail = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - tail.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...tail].map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.length === 8 && groups.every((g) => !Number.isNaN(g)) ? groups : null;
}

const v4From = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

function publicV6(ip: string): boolean {
  const g = v6Groups(ip);
  if (!g) return false;
  const allZero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  if (allZero(0, 8) || (allZero(0, 7) && g[7] === 1)) return false; // :: and ::1
  if (allZero(0, 5) && g[5] === 0xffff) return publicV4(v4From(g[6], g[7])); // mapped IPv4
  if (allZero(0, 6)) return publicV4(v4From(g[6], g[7])); // old compatible IPv4
  if (g[0] === 0x64 && g[1] === 0xff9b && allZero(2, 6)) return publicV4(v4From(g[6], g[7])); // NAT64
  if (g[0] === 0x2002) return publicV4(v4From(g[1], g[2])); // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return false; // unique local
  if ((g[0] & 0xffc0) === 0xfe80) return false; // link-local
  if ((g[0] & 0xff00) === 0xff00) return false; // multicast
  if (g[0] === 0x2001 && g[1] === 0x0db8) return false; // documentation
  return true;
}

export function isPublicAddress(ip: string): boolean {
  return net.isIPv4(ip) ? publicV4(ip) : net.isIPv6(ip) ? publicV6(ip) : false;
}

// ---- Fetching ----

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: Buffer };

/** The address lookup used for every connection: refuses to connect if any answer is not public. */
const safeLookup: net.LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 4);
    const list = addresses as { address: string; family: number }[];
    if (!list.length || !list.every((a) => isPublicAddress(a.address))) {
      return callback(Object.assign(new Error("That address isn't public."), { code: "EBLOCKED" }), "", 4);
    }
    if (options.all) return callback(null, list as never);
    callback(null, list[0].address, list[0].family);
  });
};

function checkTarget(url: URL): void {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Only web addresses.");
  if (url.username || url.password) throw new Error("No logins in addresses.");
  if (url.port !== "") throw new Error("Only the normal web ports.");
  const bare = url.hostname.replace(/^\[|\]$/g, "");
  // A number address skips the lookup, so check it here. Names are checked by safeLookup.
  if (net.isIP(bare) && !isPublicAddress(bare)) throw new Error("That address isn't public.");
  if (!net.isIP(bare) && (!bare.includes(".") || bare.endsWith(".local") || bare.endsWith(".internal") || bare.endsWith(".localhost"))) {
    throw new Error("That address isn't public.");
  }
}

function once(url: URL, accept: string, maxBytes: number, truncate: boolean): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    // The socket's own timeout only counts silence, so a page that trickles in needs a limit on the whole request.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const req = client.request(
      url,
      {
        method: "GET",
        lookup: safeLookup,
        headers: {
          // Some sites only hand their preview tags to something that looks like a browser.
          "user-agent": "Mozilla/5.0 (compatible; JournalLinkPreview/1.0; +https://notes.jnsy.studio)",
          accept,
          "accept-language": "en",
          "accept-encoding": "identity",
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) });
        res.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) {
            if (!truncate) {
              req.destroy();
              return reject(new Error("Too big."));
            }
            chunks.push(chunk.subarray(0, chunk.length - (size - maxBytes)));
            req.destroy();
            return finish();
          }
          chunks.push(chunk);
        });
        res.on("end", finish);
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error("Timed out.")));
    req.on("error", reject);
    deadline = setTimeout(() => req.destroy(new Error("Timed out.")), TIMEOUT_MS);
    req.on("close", () => clearTimeout(deadline));
    req.end();
  });
}

/** GET with hand-followed, re-checked redirects. Returns the reply and the address it finally came from. */
async function get(start: string, accept: string, maxBytes: number, truncate: boolean): Promise<{ reply: Reply; url: URL }> {
  let url = new URL(start);
  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    checkTarget(url);
    const reply = await once(url, accept, maxBytes, truncate);
    const location = reply.headers.location;
    if (reply.status >= 300 && reply.status < 400 && location) {
      url = new URL(location, url);
      continue;
    }
    if (reply.status < 200 || reply.status >= 300) throw new Error(`The site said ${reply.status}.`);
    return { reply, url };
  }
  throw new Error("Too many redirects.");
}

// ---- Reading the page ----

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function decodeEntities(s: string): string {
  return s.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (whole, dec, hex, name) => {
    if (name) return ENTITIES[name.toLowerCase()] ?? whole;
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
  });
}

const tidy = (s: string | undefined, max: number) => {
  // eslint-disable-next-line no-control-regex
  const text = decodeEntities(s ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return text ? text.slice(0, max) : undefined;
};

// The pages are chosen by strangers, so these walk the text once. A single regex for a whole tag or title
// rescans the rest of the page from every unfinished one, which takes minutes on a page built to do that.

function metaTags(html: string): string[] {
  const tags: string[] = [];
  const open = /<meta\b/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const end = html.indexOf(">", m.index);
    if (end < 0) break;
    tags.push(html.slice(m.index, end + 1));
    open.lastIndex = end + 1;
  }
  return tags;
}

/** What's inside the first <title>, or undefined if there isn't a finished one. */
function titleOf(text: string): string | undefined {
  const start = text.search(/<title/i);
  const from = start < 0 ? -1 : text.indexOf(">", start) + 1;
  if (from <= 0) return undefined;
  const close = /<\/title>/gi;
  close.lastIndex = from;
  const end = close.exec(text);
  return end ? text.slice(from, end.index) : undefined;
}

/** The meta tags we care about, from the start of a page. */
export function readMeta(html: string, base: string): { title?: string; site?: string; image?: string; bandcamp?: string; pins?: number } {
  const meta = new Map<string, string>();
  for (const tag of metaTags(html)) {
    const attrs: Record<string, string> = {};
    for (const m of tag.matchAll(/(?<![a-zA-Z:_-])([a-zA-Z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
      attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
    }
    const key = (attrs.property ?? attrs.name ?? "").toLowerCase();
    if (key && attrs.content !== undefined && !meta.has(key)) meta.set(key, attrs.content);
  }
  const pageTitle = titleOf(html);
  const imageRef = meta.get("og:image") ?? meta.get("og:image:url") ?? meta.get("twitter:image");
  let image: string | undefined;
  if (imageRef) {
    try {
      const u = new URL(decodeEntities(imageRef), base);
      if (u.protocol === "http:" || u.protocol === "https:") image = u.toString();
    } catch {
      /* a broken picture address just means no picture */
    }
  }
  const video = decodeEntities(meta.get("og:video:secure_url") ?? meta.get("og:video") ?? "");
  const pins = Number(meta.get("pinterestapp:pins"));
  return {
    pins: Number.isInteger(pins) && pins >= 0 && pins < 10_000_000 ? pins : undefined,
    title: tidy(meta.get("og:title") ?? meta.get("twitter:title") ?? pageTitle, 200),
    site: tidy(meta.get("og:site_name"), 80),
    image,
    bandcamp: video.startsWith("https://bandcamp.com/EmbeddedPlayer/") ? video : undefined,
  };
}

// ---- Pinterest boards ----

const NOT_A_BOARD = new Set(["pin", "ideas", "search", "today", "explore", "business", "settings", "about", "topics", "video", "watch", "news_hub", "_"]);

/** The public feed address for a Pinterest board link (pinterest.com/<user>/<board>/), or null if it isn't one. */
export function pinterestBoardFeed(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)pinterest\.[a-z]{2,3}(\.[a-z]{2})?$/i.test(u.hostname)) return null;
  const parts = u.pathname.split("/").filter(Boolean);
  if (parts.length !== 2 || NOT_A_BOARD.has(parts[0].toLowerCase())) return null;
  const board = parts[1].replace(/\.rss$/i, "");
  if (!parts.every((p) => /^[A-Za-z0-9%._~-]+$/.test(p)) || !board) return null;
  return `https://www.pinterest.com/${parts[0]}/${board}.rss`;
}

/** The board's name and the pictures of its recent pins, from its feed. Only Pinterest's own picture host is accepted. */
export function readBoardFeed(xml: string): { title?: string; images: string[] } {
  const cdata = (s: string) => s.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, "$1");
  const head = xml.split(/<item>/i)[0];
  const title = tidy(cdata(titleOf(head) ?? ""), 120);
  const images: string[] = [];
  for (const m of xml.matchAll(/(?:<|&lt;)img\s+src=(?:&quot;|")(https:\/\/i\.pinimg\.com\/[A-Za-z0-9/_.-]+)(?:&quot;|")/gi)) {
    // The feed gives small 236 pixel pictures. The 474 size is the next one up and looks better in a collage.
    const url = m[1].replace("/236x/", "/474x/");
    if (!images.includes(url)) images.push(url);
  }
  return { title, images };
}

async function fetchImage(url: string, max: number): Promise<{ type: string; data: string } | undefined> {
  try {
    const { reply } = await get(url, "image/*", max, false);
    const type = String(reply.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    if (IMAGE_TYPES.includes(type) && reply.body.length > 0) return { type, data: reply.body.toString("base64") };
  } catch {
    /* a missing picture just leaves a gap in the collage */
  }
  return undefined;
}

/** YouTube doesn't put preview tags on its pages for outside visitors, but it has an official lookup for exactly this. */
async function youtubeMeta(url: string): Promise<{ title?: string; site?: string; image?: string }> {
  const { reply } = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(url)}`, "application/json", 100 * 1024, false);
  const d = JSON.parse(reply.body.toString("utf8")) as { title?: unknown; thumbnail_url?: unknown };
  return {
    title: tidy(typeof d.title === "string" ? d.title : undefined, 200),
    site: "YouTube",
    image: typeof d.thumbnail_url === "string" && d.thumbnail_url.startsWith("https://i.ytimg.com/") ? d.thumbnail_url : undefined,
  };
}

/** Title, site name, preview picture and (for Bandcamp) player address for a link. Throws if the page can't be read at all. */
export async function buildPreview(url: string): Promise<LinkPreviewData> {
  const feed = pinterestBoardFeed(url);
  let meta: { title?: string; site?: string; image?: string; bandcamp?: string; pins?: number };
  if (embedFor(url)?.provider === "youtube") {
    meta = await youtubeMeta(url);
  } else {
    try {
      const { reply, url: finalUrl } = await get(url, "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", PAGE_BYTES, true);
      const type = String(reply.headers["content-type"] ?? "").toLowerCase();
      if (IMAGE_TYPES.some((t) => type.startsWith(t))) {
        // A link straight to a picture (Google Images' "copy image address", say) is its own preview.
        meta = { image: finalUrl.toString() };
      } else if (!type.includes("html")) {
        throw new Error("That isn't a web page.");
      } else {
        meta = readMeta(reply.body.toString("utf8"), finalUrl.toString());
      }
    } catch (e) {
      // A board can still be built from its feed even if the page itself can't be read.
      if (!feed) throw e;
      meta = {};
    }
  }
  const out: LinkPreviewData = { title: meta.title, site: meta.site, bandcamp: meta.bandcamp, pins: meta.pins };

  if (feed) {
    try {
      const { reply } = await get(feed, "application/rss+xml,application/xml,text/xml;q=0.9,*/*;q=0.5", 1024 * 1024, true);
      const board = readBoardFeed(reply.body.toString("utf8"));
      if (board.title) out.title = board.title;
      out.site = "Pinterest";
      const pictures = await Promise.all(board.images.slice(0, 4).map((u) => fetchImage(u, 600_000)));
      const found = pictures.filter((p): p is { type: string; data: string } => !!p);
      if (found.length >= 2) out.images = found;
    } catch {
      /* no feed (a private board, say): fall back to the page's own picture below */
    }
  }

  if (!out.images && meta.image) out.image = await fetchImage(meta.image, IMAGE_BYTES);
  if (!out.title && !out.image && !out.images && !out.site) throw new Error("Nothing to show for that page.");
  return out;
}
