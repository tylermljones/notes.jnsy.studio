// GET/PUT /api/sync/<room>/picture/<id>: see src/lib/pictureServer.ts.
import { storeFromEnv } from "../../../../../../lib/liveServer.ts";
import { handlePicture, pictureStoreFromEnv } from "../../../../../../lib/pictureServer.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rooms = storeFromEnv(process.env, "sync");
const pictures = pictureStoreFromEnv(process.env);

async function respond(request: Request, { params }: { params: Promise<{ room: string; id: string }> }) {
  const { room, id } = await params;
  const res = await handlePicture(rooms, pictures, {
    method: request.method,
    room,
    id,
    authorization: request.headers.get("authorization"),
    body: async () => new Uint8Array(await request.arrayBuffer()),
    address: request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local",
  });
  const headers = { "cache-control": "no-store" };
  if (res.bytes) return new Response(res.bytes as Uint8Array<ArrayBuffer>, { status: res.status, headers: { ...headers, "content-type": "application/octet-stream" } });
  if (res.json === undefined) return new Response(null, { status: res.status, headers });
  return Response.json(res.json, { status: res.status, headers });
}

export { respond as GET, respond as PUT };
