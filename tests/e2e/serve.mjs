// Tiny static server for the browser test, so it needs no extra packages or network.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = join(import.meta.dirname, "..", "..", "out");

// Send the same security headers as the live site (from vercel.json), so the test fails
// if a change ever needs something the content policy blocks. The policy's
// upgrade-insecure-requests is left out because this server is plain http.
const vercel = JSON.parse(await readFile(join(import.meta.dirname, "..", "..", "vercel.json"), "utf8"));
const security = Object.fromEntries(
  vercel.headers[0].headers.map(({ key, value }) => [key, value.replace(/; upgrade-insecure-requests/, "")]),
);
const port = Number(process.env.PORT || 4173);
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".txt": "text/plain",
  ".woff2": "font/woff2",
  ".ico": "image/x-icon",
};

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  let file = normalize(join(root, path));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  try {
    if ((await stat(file)).isDirectory()) file = join(file, "index.html");
  } catch {
    file = file + ".html";
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...security, "content-type": types[extname(file)] || "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end("not found");
  }
}).listen(port, () => console.log(`serving out/ on http://localhost:${port}`));
