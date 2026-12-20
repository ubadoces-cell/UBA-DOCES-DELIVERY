// Servidor local do Entregador: serve os arquivos e repassa /api para a Central (padrão http://localhost:3001).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const central = process.env.CENTRAL_URL || "http://localhost:3001";
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml" };

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname.startsWith("/api/")) {
    let body = "";
    for await (const chunk of req) body += chunk;
    const r = await fetch(central + url.pathname + url.search, {
      method: req.method, headers: { "content-type": req.headers["content-type"] || "application/json", ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}) }, body: body || undefined,
    }).catch(() => null);
    if (!r) { res.statusCode = 503; return res.end('{"error":"Central fora do ar"}'); }
    res.statusCode = r.status; res.setHeader("Content-Type", "application/json");
    return res.end(await r.text());
  }
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  if (path.endsWith("/")) path += "index.html";
  try {
    const data = await readFile(join(root, path));
    res.setHeader("Content-Type", TYPES[extname(path)] || "application/octet-stream");
    res.end(data);
  } catch { res.statusCode = 404; res.end("Não encontrado"); }
}).listen(Number(process.env.PORT || 3000), () => console.log(`Entregador: http://localhost:${process.env.PORT || 3000} -> Central ${central}`));
