import { isAdmin } from "../server/admin.js";
import { database } from "../server/database.js";
import { fail, httpError, readBody } from "../server/http.js";
import { publicKey, removeSubscription, saveSubscription, sendTo } from "../server/push.js";

// Avisos no celular: só quem está dentro da Central liga, desliga ou testa.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const sql = database();
    if (!(await isAdmin(req, sql))) throw httpError(401, "Senha do painel incorreta.");
    if (req.method === "GET") return res.status(200).json({ key: await publicKey(sql) });
    if (req.method !== "POST") throw httpError(405, "Método não permitido.");
    const body = readBody(req);
    if (body.action === "ligar") {
      await saveSubscription(sql, body.subscription);
      return res.status(200).json({ ok: true });
    }
    if (body.action === "desligar" || body.action === "testar") {
      if (typeof body.endpoint !== "string" || !body.endpoint) throw httpError(400, "Aparelho não informado.");
      if (body.action === "desligar") {
        await removeSubscription(sql, body.endpoint);
        return res.status(200).json({ ok: true });
      }
      const sent = await sendTo(sql, { title: "Avisos ligados ✓", body: "É assim que o pedido novo vai chegar aqui.", tag: "teste", url: "/" }, { endpoint: body.endpoint });
      return res.status(200).json({ ok: sent > 0, sent });
    }
    throw httpError(400, "Ação inválida.");
  } catch (error) {
    return fail(res, error, "Não foi possível mexer nos avisos agora.");
  }
}
