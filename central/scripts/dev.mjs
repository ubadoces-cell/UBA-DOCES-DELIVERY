// Servidor local para testar sem Vercel e sem Neon: `npm run dev` (usa PGlite, Postgres em memória).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { useDatabaseForDev } from "../server/database.js";

const root = new URL("..", import.meta.url).pathname;
const db = new PGlite();
useDatabaseForDev({ query: async (text, params) => (await db.query(text, params)).rows });
process.env.DELIVERY_ADMIN_SECRET ||= "teste";
// ASAAS_MOCK=1 simula o Asaas: GET /__mock/pagar?qr=<id> marca o Pix como pago.
const paidQrs = new Set();
if (process.env.ASAAS_MOCK) {
  process.env.ASAAS_API_KEY ||= "mock"; process.env.ASAAS_PIX_KEY ||= "mock"; process.env.ASAAS_WEBHOOK_TOKEN ||= "mock";
  const realFetch = globalThis.fetch;
  const img = (await readFile(new URL("../assets/img/icon-512.png", import.meta.url))).toString("base64");
  let n = 0;
  globalThis.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes("asaas.com")) return realFetch(url, opts);
    const json = (d) => new Response(JSON.stringify(d), { status: 200, headers: { "content-type": "application/json" } });
    if (u.endsWith("/pix/qrCodes/static")) { n += 1; return json({ id: `QR${n}`, payload: `00020126PIXMOCK${n}`, encodedImage: img }); }
    const qr = new URL(u).searchParams.get("pixQrCodeId");
    if (qr) return json({ data: paidQrs.has(qr) ? [{ id: `pay_${qr}`, status: "RECEIVED", value: 9999, pixQrCodeId: qr }] : [] });
    const m = u.match(/\/payments\/pay_(.+)$/);
    if (m) return json({ id: `pay_${m[1]}`, status: paidQrs.has(m[1]) ? "RECEIVED" : "PENDING", value: 9999, pixQrCodeId: m[1] });
    return new Response("{}", { status: 404 });
  };
}
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".jpg": "image/jpeg", ".png": "image/png", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml" };

createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (url.pathname === "/__mock/pagar") { paidQrs.add(url.searchParams.get("qr")); return res.end("pago"); }
  if (url.pathname.startsWith("/api/")) {
    const name = url.pathname.slice(5).replace(/[^a-z-]/g, "");
    let body = "";
    for await (const chunk of req) body += chunk;
    req.query = Object.fromEntries(url.searchParams);
    req.body = body ? JSON.parse(body) : {};
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(data)); return res; };
    try { return (await import(`../api/${name}.js`)).default(req, res); } catch { res.statusCode = 404; return res.end("{}"); }
  }
  let path = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
  if (path.endsWith("/")) path += "index.html";
  try {
    const data = await readFile(join(root, path));
    res.setHeader("Content-Type", TYPES[extname(path)] || "application/octet-stream");
    res.end(data);
  } catch { res.statusCode = 404; res.end("Não encontrado"); }
}).listen(Number(process.env.PORT || 3001), () => console.log(`Central local: http://localhost:${process.env.PORT || 3001} (senha ${process.env.DELIVERY_ADMIN_SECRET})`));
