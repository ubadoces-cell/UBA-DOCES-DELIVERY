import { changePassword, isAdmin } from "../server/admin.js";
import { database } from "../server/database.js";
import { fail, httpError, readBody } from "../server/http.js";

// Trocar a senha da Central: precisa estar dentro dela e digitar a senha atual de novo.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST") throw httpError(405, "Método não permitido.");
    const sql = database();
    if (!(await isAdmin(req, sql))) throw httpError(401, "Senha do painel incorreta.");
    const body = readBody(req);
    await changePassword(req, sql, body.atual, body.nova);
    return res.status(200).json({ ok: true });
  } catch (error) {
    return fail(res, error, "Não foi possível trocar a senha agora.");
  }
}
