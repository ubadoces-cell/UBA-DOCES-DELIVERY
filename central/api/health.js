import { database } from "../server/database.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    await database().query("SELECT 1 AS ok", []);
    return res.status(200).json({ database: true, admin: Boolean(process.env.DELIVERY_ADMIN_SECRET) });
  } catch {
    return res.status(503).json({ database: false, admin: Boolean(process.env.DELIVERY_ADMIN_SECRET) });
  }
}
