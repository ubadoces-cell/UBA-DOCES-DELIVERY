import { timingSafeEqual } from "node:crypto";

export function readBody(req) {
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  return req.body && typeof req.body === "object" ? req.body : {};
}

function safeEqual(left, right) {
  const a = Buffer.from(String(left || ""));
  const b = Buffer.from(String(right || ""));
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

export function isAdmin(req) {
  const secret = String(process.env.DELIVERY_ADMIN_SECRET || "").trim().toLowerCase();
  if (!secret) return false;
  const authorization = String(req.headers.authorization || "");
  const bearer = (authorization.match(/^Bearer\s+(.+)$/i)?.[1] || "").trim().toLowerCase();
  return safeEqual(bearer, secret);
}

export function fail(res, error, fallback) {
  if (!error.statusCode) console.error(error);
  return res.status(error.statusCode || 500).json({
    error: error.statusCode ? error.message : fallback,
  });
}

export function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}
