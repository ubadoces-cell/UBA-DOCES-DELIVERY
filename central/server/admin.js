// Senha da Central. Começa com a do Vercel (DELIVERY_ADMIN_SECRET); depois de trocada em Configurações, vale a do banco.
// No banco fica só o hash. Esqueceu a senha? Troque DELIVERY_ADMIN_SECRET no Vercel: a do Vercel volta a valer.
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { database, ensureSchema } from "./database.js";
import { httpError } from "./http.js";

const derive = promisify(scrypt);
const MAX_FAILS = 10; // por aparelho/rede, a cada 10 minutos
const MIN_SIZE = 6;
const EASY = new Set(["123456", "1234567", "12345678", "123456789", "1234567890", "654321", "ubadoces", "uba123", "senha123", "abc123", "qwerty", "alfajor"]);

// Maiúscula/minúscula e espaço nas pontas não atrapalham (o celular costuma pôr maiúscula sozinho).
const clean = (v) => String(v ?? "").trim().toLowerCase();
const digest = (v) => createHash("sha256").update(v).digest();
const envSecret = () => clean(process.env.DELIVERY_ADMIN_SECRET);
const envMark = () => digest(`uba-env:${envSecret()}`).toString("hex").slice(0, 12);

async function hashOf(password, salt) { return (await derive(password, salt, 32)).toString("hex"); }
async function stored(sql) {
  const row = (await sql.query(`SELECT salt, hash, env_mark FROM delivery_admin WHERE id=1`, []))[0];
  return row && row.env_mark === envMark() ? row : null;
}

// Evita refazer o hash a cada atualização da tela; se a senha mudar, o hash muda e a lembrança não serve mais.
const known = new Set();
async function matches(sql, password) {
  if (!password || password.length > 72) return false;
  const row = await stored(sql);
  if (!row) return envSecret() !== "" && timingSafeEqual(digest(password), digest(envSecret()));
  const key = `${digest(password).toString("hex")}:${row.hash}`;
  if (known.has(key)) return true;
  const ok = timingSafeEqual(Buffer.from(await hashOf(password, row.salt), "hex"), Buffer.from(row.hash, "hex"));
  if (ok) { if (known.size > 50) known.clear(); known.add(key); }
  return ok;
}

const ipOf = (req) => String(req.headers["x-real-ip"] || req.headers["x-forwarded-for"] || "local").split(",")[0].trim().slice(0, 60);
async function guarded(req, sql, password) {
  const ip = ipOf(req);
  const f = (await sql.query(`SELECT fails FROM delivery_login_fails WHERE ip=$1 AND since > NOW() - INTERVAL '10 minutes'`, [ip]))[0];
  if (f && f.fails >= MAX_FAILS) throw httpError(429, "Muitas senhas erradas. Espere 10 minutos e tente de novo.");
  if (await matches(sql, password)) return true;
  await sql.query(`INSERT INTO delivery_login_fails(ip, fails, since) VALUES($1, 1, NOW())
    ON CONFLICT(ip) DO UPDATE SET
      fails = CASE WHEN delivery_login_fails.since > NOW() - INTERVAL '10 minutes' THEN delivery_login_fails.fails + 1 ELSE 1 END,
      since = CASE WHEN delivery_login_fails.since > NOW() - INTERVAL '10 minutes' THEN delivery_login_fails.since ELSE NOW() END`, [ip]);
  return false;
}

export async function isAdmin(req, sql = database()) {
  const password = clean(String(req.headers.authorization || "").match(/^Bearer\s+(.+)$/i)?.[1]);
  if (!password || password.length > 72) return false; // sem senha, ou crachá do entregador
  await ensureSchema(sql);
  return guarded(req, sql, password);
}

export async function changePassword(req, sql, current, next) {
  if (!(await guarded(req, sql, clean(current)))) throw httpError(400, "A senha atual não está certa.");
  const raw = String(next ?? "").trim();
  const password = clean(raw);
  if (password.length < MIN_SIZE) throw httpError(400, `A senha nova precisa ter pelo menos ${MIN_SIZE} letras ou números.`);
  if (password.length > 72) throw httpError(400, "A senha nova está comprida demais.");
  if (!/^[\x21-\x7e]+$/.test(raw)) throw httpError(400, "Use letras sem acento, números ou símbolos, sem espaço.");
  if (EASY.has(password) || /^(.)\1+$/.test(password)) throw httpError(400, "Essa senha é muito fácil de adivinhar. Escolha outra.");
  if (password === clean(current)) throw httpError(400, "A senha nova é igual à atual.");
  const salt = randomBytes(16).toString("hex");
  await sql.query(`INSERT INTO delivery_admin(id, salt, hash, env_mark, updated_at) VALUES(1,$1,$2,$3,NOW())
    ON CONFLICT(id) DO UPDATE SET salt=excluded.salt, hash=excluded.hash, env_mark=excluded.env_mark, updated_at=NOW()`,
    [salt, await hashOf(password, salt), envMark()]);
  await sql.query(`DELETE FROM delivery_push_subs`, []); // quem tinha a senha antiga para de receber avisos
}
