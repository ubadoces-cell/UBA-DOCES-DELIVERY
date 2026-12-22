// Aviso de pedido novo no celular da Central (Web Push), mesmo com o app fechado.
// Nada de nome, telefone ou endereço do cliente no aviso: só o bairro e o total.
import { setTimeout as sleep } from "node:timers/promises";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { brl } from "../shared/store.js";
import { httpError } from "./http.js";

const SUBJECT = "https://uba-delivery-central.vercel.app";
const HOSTS = ["fcm.googleapis.com", "push.services.mozilla.com", "push.apple.com", "notify.windows.com"];
const MAX_SUBS = 20;
const SEND_OPTIONS = { TTL: 300, urgency: "high", timeout: 8000 };

// Só para testes: troca o envio de verdade por um de mentira.
let deliver = sendNotification;
export function useSenderForTests(fn) { deliver = fn || sendNotification; }

// As chaves são criadas uma vez só e ficam no banco. As do Vercel valem se as duas estiverem lá.
async function vapidKeys(sql) {
  const publicEnv = String(process.env.DELIVERY_VAPID_PUBLIC || "").trim();
  const privateEnv = String(process.env.DELIVERY_VAPID_PRIVATE || "").trim();
  if (publicEnv && privateEnv) return { publicKey: publicEnv, privateKey: privateEnv };
  const read = async () => (await sql.query(`SELECT public_key, private_key FROM delivery_push_keys WHERE id=1`, []))[0];
  let row = await read();
  if (!row) {
    const made = generateVAPIDKeys();
    // Se duas chamadas criarem ao mesmo tempo, vale a primeira que gravou.
    await sql.query(`INSERT INTO delivery_push_keys(id, public_key, private_key) VALUES(1,$1,$2) ON CONFLICT(id) DO NOTHING`, [made.publicKey, made.privateKey]);
    row = await read();
  }
  return { publicKey: row.public_key, privateKey: row.private_key };
}

export async function publicKey(sql) { return (await vapidKeys(sql)).publicKey; }

function checkSubscription(subscription) {
  const bad = () => httpError(400, "Não deu para ligar os avisos neste aparelho.");
  const endpoint = subscription?.endpoint;
  const { p256dh, auth } = subscription?.keys || {};
  if (typeof endpoint !== "string" || endpoint.length > 1000) throw bad();
  let url;
  try { url = new URL(endpoint); } catch { throw bad(); }
  if (url.protocol !== "https:" || url.port || url.username || url.password) throw bad();
  if (!HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`))) throw bad();
  if (typeof p256dh !== "string" || !/^[A-Za-z0-9_-]{80,100}={0,2}$/.test(p256dh)) throw bad();
  if (typeof auth !== "string" || !/^[A-Za-z0-9_-]{16,48}={0,2}$/.test(auth)) throw bad();
  return { endpoint, p256dh, auth };
}

export async function saveSubscription(sql, subscription) {
  const s = checkSubscription(subscription);
  await sql.query(`INSERT INTO delivery_push_subs(endpoint, p256dh, auth) VALUES($1,$2,$3)
    ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, created_at=NOW()`, [s.endpoint, s.p256dh, s.auth]);
  // Guarda só os aparelhos mais recentes.
  await sql.query(`DELETE FROM delivery_push_subs WHERE endpoint NOT IN
    (SELECT endpoint FROM delivery_push_subs ORDER BY created_at DESC LIMIT ${MAX_SUBS})`, []);
}

export async function removeSubscription(sql, endpoint) {
  await sql.query(`DELETE FROM delivery_push_subs WHERE endpoint=$1`, [String(endpoint ?? "")]);
}

// Manda para todos os aparelhos (ou só para um). Devolve quantos receberam.
export async function sendTo(sql, payload, { endpoint } = {}) {
  const subs = endpoint === undefined
    ? await sql.query(`SELECT endpoint, p256dh, auth FROM delivery_push_subs`, [])
    : await sql.query(`SELECT endpoint, p256dh, auth FROM delivery_push_subs WHERE endpoint=$1`, [String(endpoint)]);
  if (!subs.length) return 0;
  const options = { ...SEND_OPTIONS, vapidDetails: { subject: SUBJECT, ...(await vapidKeys(sql)) } };
  const body = JSON.stringify(payload);
  const results = await Promise.allSettled(subs.map(async (s) => {
    try {
      await deliver({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, options);
    } catch (error) {
      // 404/410: o aparelho não existe mais para o serviço de avisos.
      if (error.statusCode === 404 || error.statusCode === 410) await removeSubscription(sql, s.endpoint);
      else console.error("Aviso não enviado:", error.statusCode || error.message);
      throw error;
    }
    await sql.query(`UPDATE delivery_push_subs SET last_ok_at=NOW() WHERE endpoint=$1`, [s.endpoint]);
  }));
  return results.filter((r) => r.status === "fulfilled").length;
}

// A espera não segura o processo aberto sozinha (no Vercel quem segura é o waitUntil).
const pause = (ms) => sleep(ms, undefined, { ref: false });

// Avisa na hora e repete enquanto o pedido continuar "novo". Nunca lança erro.
export async function alertNewOrder(sql, orderId, { every = 25000, times = 10, wait = pause, send = sendTo } = {}) {
  const hasSubs = async () => (await sql.query(`SELECT 1 FROM delivery_push_subs LIMIT 1`, [])).length > 0;
  let createdAt = null; // depois de "Começar do zero" o número se repete: não é o mesmo pedido
  try {
    for (let n = 0; n < times; n += 1) {
      try {
        if (n > 0) await wait(every);
        if (!(await hasSubs())) return;
        const order = (await sql.query(`SELECT status, total, customer->>'bairro' AS bairro, created_at::text AS created FROM delivery_orders WHERE id=$1`, [orderId]))[0];
        if (!order || order.status !== "novo" || (createdAt && order.created !== createdAt)) return;
        createdAt = order.created;
        await send(sql, {
          title: n ? `🛎️ Pedido #${orderId} esperando você aceitar` : `🛎️ Pedido novo #${orderId}`,
          body: `${order.bairro} · ${brl(Number(order.total))}`,
          tag: `pedido-${orderId}`,
          orderId,
          url: "/",
        });
        if (!(await hasSubs())) return;
      } catch (error) {
        console.error(error); // uma falha não impede a próxima tentativa
      }
    }
  } catch (error) {
    console.error(error);
  }
}
