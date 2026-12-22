import { cleanLocation } from "../shared/store.js";
import { locateBairro, roadKm } from "../server/distances.js";
import { isAdmin } from "../server/admin.js";
import { fail, httpError, readBody } from "../server/http.js";

// Só o painel (com senha). "achar" localiza um bairro; "medir" devolve os km da loja até os pontos.
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method !== "POST") throw httpError(405, "Método não permitido.");
    if (!(await isAdmin(req))) throw httpError(401, "Senha do painel incorreta.");
    const body = readBody(req);
    if (body.action === "achar") {
      const bairro = String(body.bairro || "").trim().slice(0, 60);
      if (!bairro) throw httpError(400, "Informe o bairro.");
      const others = Array.isArray(body.others) ? body.others.slice(0, 200).map((o) => String(o).slice(0, 60)) : [];
      return res.status(200).json({ point: await locateBairro(bairro, others) });
    }
    if (body.action === "medir") {
      const store = cleanLocation(body.store);
      const points = (Array.isArray(body.points) ? body.points : []).slice(0, 80).map(cleanLocation);
      if (!store || points.some((p) => !p)) throw httpError(400, "Localização inválida.");
      return res.status(200).json({ km: await roadKm(store, points) });
    }
    throw httpError(400, "Ação inválida.");
  } catch (error) {
    return fail(res, error, "Não foi possível medir as distâncias.");
  }
}
