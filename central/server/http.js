export function readBody(req) {
  if (typeof req.body === "string") return JSON.parse(req.body || "{}");
  return req.body && typeof req.body === "object" ? req.body : {};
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
