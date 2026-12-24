// GET/PUT/DELETE /api/live/<room>: see src/lib/liveServer.ts.
import { handleLive, limitsFor, LIVE_LIMITS, storeFromEnv,type LiveRequest } from "../../../../lib/liveServer.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const store = storeFromEnv(process.env);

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
  const res = await handleLive(store, req, limitsFor(process.env, LIVE_LIMITS));
  const headers = { "cache-control": "no-store" };
  if (res.json === undefined) return new Response(null, { status: res.status, headers });
  return Response.json(res.json, { status: res.status, headers });
}

export { respond as GET, respond as PUT, respond as DELETE };
