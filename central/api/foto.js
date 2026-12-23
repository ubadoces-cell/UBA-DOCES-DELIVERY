import { randomBytes } from "node:crypto";
import { isAdmin } from "../server/admin.js";
import { database, ensureSchema } from "../server/database.js";
import { fail, httpError, readBody } from "../server/http.js";

const MAX_BYTES = 1_500_000;

// Fotos dos sabores adicionados pela Central. GET ?id= é público (o cardápio mostra); enviar só com a senha.
export default async function handler(req, res) {
  try {
    const sql = database();
    if (req.method === "GET") {
      const id = String(req.query?.id || "");
      if (!/^[a-z0-9_-]{8,40}$/i.test(id)) throw httpError(404, "Foto não encontrada.");
      await ensureSchema(sql);
      const rows = await sql.query(`SELECT data FROM delivery_photos WHERE id=$1`, [id]);
      if (!rows[0]) throw httpError(404, "Foto não encontrada.");
      res.setHeader("Content-Type", "image/jpeg");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "public, max-age=31536000, s-maxage=31536000, immutable"); // foto nova ganha id novo
      return res.status(200).end(Buffer.from(rows[0].data, "base64"));
    }
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") throw httpError(405, "Método não permitido.");
    if (!(await isAdmin(req, sql))) throw httpError(401, "Senha do painel incorreta.");
    const photo = Buffer.from(String(readBody(req).data || ""), "base64");
    if (photo.length > MAX_BYTES) throw httpError(413, "A foto ficou grande demais. Escolha outra.");
    if (photo.length < 100 || photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) throw httpError(400, "Essa foto não abriu. Escolha outra.");
    await ensureSchema(sql);
    const id = randomBytes(12).toString("base64url");
    await sql.query(`INSERT INTO delivery_photos(id, data) VALUES($1, $2)`, [id, photo.toString("base64")]);
    return res.status(201).json({ img: `/api/foto?id=${id}` });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    return fail(res, error, "Não foi possível guardar a foto agora.");
  }
}
