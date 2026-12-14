// GET /api/preview?url=<address>: the title and preview picture for a link card. See src/lib/linkPreview.ts.
import { buildPreview } from "../../../lib/linkPreview.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A simple per-visitor limit, so this can't be used to hammer other sites. Each server instance keeps its own count.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
const hits = new Map<string, number[]>();

function allowed(address: string, now = Date.now()): boolean {
  const recent = (hits.get(address) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(address, recent);
    return false;
  }
  recent.push(now);
  hits.set(address, recent);
  if (hits.size > 5000) for (const [k, v] of hits) if (v.every((t) => now - t >= WINDOW_MS)) hits.delete(k);
  return true;
}

const headers = { "cache-control": "no-store" };

export async function GET(request: Request) {
  // Only our own pages should call this.
  if (request.headers.get("sec-fetch-site") === "cross-site") return Response.json({ error: "Not allowed." }, { status: 403, headers });
  const address = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
  if (!allowed(address)) return Response.json({ error: "Too many previews. Try again in a minute." }, { status: 429, headers });

  const url = new URL(request.url).searchParams.get("url") ?? "";
  if (url.length > 2000 || !/^https?:\/\//i.test(url)) return Response.json({ error: "Not a web address." }, { status: 400, headers });
  try {
    return Response.json(await buildPreview(url), { headers });
  } catch (e) {
    // A site that can't be read is normal (it blocks previews, it's down, it isn't public), so this is not an error
    // status: the card simply stays a plain link. The reason is only for people reading the network tab.
    return Response.json({ unavailable: e instanceof Error ? e.message : "No preview." }, { headers });
  }
}
