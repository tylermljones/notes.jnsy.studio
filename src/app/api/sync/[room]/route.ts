// GET/PUT/DELETE /api/sync/<room>: journal sync. Same rules as /api/live but a bigger cap and no expiry (SYNC_LIMITS in src/lib/liveServer.ts).
import { limitsFor, storeFromEnv, SYNC_LIMITS,type LiveRequest } from "../../../../lib/liveServer.ts";
import { handleSync, pictureStoreFromEnv } from "../../../../lib/pictureServer.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const store = storeFromEnv(process.env, "sync");
const pictures = pictureStoreFromEnv(process.env);

async function respond(request: Request, { params }: { params: Promise<{ room: string }> }) {
  const { room } = await params;
  const req: LiveRequest = {
    method: request.method,
    room,
    have: new URL(request.url).searchParams.get("v"),
    authorization: request.headers.get("authorization"),
    body: () => request.json(),
    address: request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local",
  };
  const res = await handleSync(store, pictures, req, limitsFor(process.env, SYNC_LIMITS));
  const headers = { "cache-control": "no-store" };
  if (res.json === undefined) return new Response(null, { status: res.status, headers });
  return Response.json(res.json, { status: res.status, headers });
}

export { respond as GET, respond as PUT, respond as DELETE };
