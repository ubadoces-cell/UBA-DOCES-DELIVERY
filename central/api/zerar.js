import { isAdmin } from "../server/admin.js";
import { database } from "../server/database.js";
import { fail, httpError, readBody } from "../server/http.js";
import { countData, resetData } from "../server/reset.js";

// Só a Central, com senha. GET conta o que existe; POST {confirma:"ZERAR"} apaga.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const sql = database();
    if (!(await isAdmin(req, sql))) throw httpError(401, "Senha do painel incorreta.");
    if (req.method === "GET") return res.status(200).json(await countData(sql));
    if (req.method !== "POST") throw httpError(405, "Método não permitido.");
    if (String(readBody(req).confirma || "").trim().toUpperCase() !== "ZERAR") throw httpError(400, "Digite ZERAR para confirmar.");
    return res.status(200).json({ ok: true, apagados: await resetData(sql) });
  } catch (error) {
    return fail(res, error, "Não foi possível zerar agora. Nada foi apagado.");
  }
}
