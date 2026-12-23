import { DEFAULT_SETTINGS, normalizeSettings, publicSettings, storeStatus } from "../shared/store.js";
import { database } from "../server/database.js";
import { isAdmin } from "../server/admin.js";
import { fail, httpError, readBody } from "../server/http.js";
import { loadSettings, mergeMenu, saveSettings } from "../server/settings.js";
import { asaasEnabled } from "../server/asaas.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      try {
        const { settings, updatedAt } = await loadSettings(database());
        return res.status(200).json({
          settings: (await isAdmin(req)) ? settings : publicSettings(settings),
          status: storeStatus(settings), updatedAt, database: true, pixOnline: asaasEnabled(),
        });
      } catch (error) {
        if (error.statusCode === 429) throw error;
        console.error(error);
        const settings = publicSettings(normalizeSettings(DEFAULT_SETTINGS));
        return res.status(200).json({ settings, status: storeStatus(settings), updatedAt: null, database: false });
      }
    }
    if (req.method !== "PUT") throw httpError(405, "Método não permitido.");
    if (!(await isAdmin(req))) throw httpError(401, "Senha do painel incorreta.");
    const sql = database();
    const current = await loadSettings(sql);
    const saved = await saveSettings(sql, mergeMenu(current.settings, readBody(req)));
    return res.status(200).json({ ...saved, status: storeStatus(saved.settings), database: true });
  } catch (error) {
    return fail(res, error, "Não foi possível acessar as configurações.");
  }
}
