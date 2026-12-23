import { isAdmin } from "../server/admin.js";
import { database, ensureSchema } from "../server/database.js";
import { fail, httpError, readBody } from "../server/http.js";

// Movimento do site do cliente: quantas pessoas chegaram em cada etapa. Guarda só números por dia.
export const PASSOS = ["abriu", "abriu_rede", "sacola", "entrega", "gps_falhou", "navegador", "pagamento", "pedido", "whatsapp"];
const TODAY = "(NOW() AT TIME ZONE 'America/Fortaleza')::date";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    const sql = database();
    if (req.method === "POST") {
      const passo = String(readBody(req).passo || "");
      if (!PASSOS.includes(passo)) throw httpError(400, "Etapa inválida.");
      await ensureSchema(sql);
      await sql.query(`INSERT INTO delivery_steps(day, step, n) VALUES(${TODAY}, $1, 1)
        ON CONFLICT (day, step) DO UPDATE SET n = delivery_steps.n + 1`, [passo]);
      return res.status(200).json({ ok: true });
    }
    if (req.method !== "GET") throw httpError(405, "Método não permitido.");
    if (!(await isAdmin(req, sql))) throw httpError(401, "Senha do painel incorreta.");
    await ensureSchema(sql);
    const rows = await sql.query(`SELECT step, SUM(n)::int AS week, COALESCE(SUM(n) FILTER (WHERE day = ${TODAY}), 0)::int AS today
      FROM delivery_steps WHERE day > ${TODAY} - 7 GROUP BY step`, []);
    return res.status(200).json({ passos: Object.fromEntries(rows.map((r) => [r.step, { today: r.today, week: r.week }])) });
  } catch (error) {
    return fail(res, error, "Não foi possível ver o movimento agora.");
  }
}
