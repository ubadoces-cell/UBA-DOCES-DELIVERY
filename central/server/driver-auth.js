import { createHmac, timingSafeEqual } from "node:crypto";
import { httpError } from "./http.js";

const TTL_MS = 16 * 60 * 60 * 1000;

function secret() {
  const s = String(process.env.DELIVERY_DRIVER_SECRET || process.env.DELIVERY_ADMIN_SECRET || "");
  if (!s) throw httpError(503, "Acesso do entregador não configurado.");
  return `driver:${s}`;
}

const sign = (payload) => createHmac("sha256", secret()).update(payload).digest("base64url");

export function driverToken(driverId) {
  const payload = Buffer.from(JSON.stringify({ d: driverId, e: Date.now() + TTL_MS })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

// Devolve o id do entregador do token, ou lança 401.
export function readDriverToken(req) {
  const authorization = String(req.headers.authorization || "");
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || "";
  const [payload, sig] = token.split(".");
  if (!payload || !sig) throw httpError(401, "Entre de novo com o seu PIN.");
  const a = Buffer.from(sig); const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) throw httpError(401, "Entre de novo com o seu PIN.");
  let data;
  try { data = JSON.parse(Buffer.from(payload, "base64url").toString()); } catch { throw httpError(401, "Entre de novo com o seu PIN."); }
  if (!data?.d || !(data.e > Date.now())) throw httpError(401, "Seu acesso expirou. Entre de novo com o PIN.");
  return String(data.d);
}

export function pinMatches(pin, wanted) {
  const a = Buffer.from(String(pin || "")); const b = Buffer.from(String(wanted || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}
