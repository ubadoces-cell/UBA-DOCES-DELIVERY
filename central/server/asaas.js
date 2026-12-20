// Integração Pix com o Asaas: QR Code estático com valor exato, uso único, por pedido.
// Fica desligada até ASAAS_API_KEY e ASAAS_PIX_KEY estarem configuradas no Vercel.
import { httpError } from "./http.js";

const BASE = {
  production: "https://api.asaas.com/v3",
  sandbox: "https://api-sandbox.asaas.com/v3",
};

export function asaasEnabled() {
  return Boolean(process.env.ASAAS_API_KEY && process.env.ASAAS_PIX_KEY);
}

async function call(path, options = {}) {
  const base = BASE[process.env.ASAAS_ENV === "sandbox" ? "sandbox" : "production"];
  const r = await fetch(`${base}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "uba-delivery",
      access_token: process.env.ASAAS_API_KEY,
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(10000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    console.error("Asaas", r.status, JSON.stringify(data).slice(0, 500));
    throw httpError(502, "O Pix está indisponível agora. Você pode pagar na entrega.");
  }
  return data;
}

export async function createPixQr(orderId, total) {
  const data = await call("/pix/qrCodes/static", {
    method: "POST",
    body: JSON.stringify({
      addressKey: process.env.ASAAS_PIX_KEY,
      description: `UBA Delivery pedido ${orderId}`,
      value: total,
      format: "ALL",
      expirationSeconds: 6 * 60 * 60,
      allowsMultiplePayments: false,
      externalReference: `uba-delivery-${orderId}`,
    }),
  });
  return {
    qrId: data.id,
    payload: data.payload,
    image: data.encodedImage || null,
    value: total,
    status: "pendente",
    createdAt: new Date().toISOString(),
    checkedAt: null,
  };
}

const PAID = new Set(["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"]);

// Procura no Asaas um pagamento recebido para o QR do pedido.
export async function findPaidPayment(qrId, total) {
  const data = await call(`/payments?pixQrCodeId=${encodeURIComponent(qrId)}&limit=10`);
  return (data.data || []).find((p) => PAID.has(p.status) && Number(p.value) + 0.001 >= Number(total)) || null;
}

export async function getPayment(paymentId) {
  return call(`/payments/${encodeURIComponent(paymentId)}`);
}

export { PAID };
