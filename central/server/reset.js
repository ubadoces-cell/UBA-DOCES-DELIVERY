// "Começar do zero": apaga pedidos, clientes (ficam dentro dos pedidos), créditos de troco e posições dos entregadores.
// Cardápio, taxas, horários, contatos, entregadores e senha não são tocados. Antes de apagar, guarda uma cópia no banco.
import { loadSettings, saveSettings } from "./settings.js";

export async function countData(sql) {
  const r = (await sql.query(`SELECT
    (SELECT COUNT(*)::int FROM delivery_orders) AS orders,
    (SELECT COUNT(*)::int FROM delivery_orders WHERE status NOT IN ('entregue','cancelado')) AS open,
    (SELECT COUNT(DISTINCT customer->>'phone')::int FROM delivery_orders) AS customers,
    (SELECT COALESCE(SUM(amount),0)::float FROM delivery_credits_ledger) AS credit`, []))[0];
  return { orders: r.orders, open: r.open, customers: r.customers, credit: Number(r.credit) || 0 };
}

export async function resetData(sql) {
  const before = await countData(sql);
  // Um comando só: ou guarda a cópia e apaga tudo, ou não faz nada.
  await sql.query(`WITH o AS (DELETE FROM delivery_orders RETURNING *),
      c AS (DELETE FROM delivery_credits_ledger RETURNING *),
      l AS (DELETE FROM delivery_driver_locations RETURNING *)
    INSERT INTO delivery_backups(data) SELECT jsonb_build_object(
      'orders', COALESCE((SELECT jsonb_agg(to_jsonb(o)) FROM o), '[]'::jsonb),
      'credits', COALESCE((SELECT jsonb_agg(to_jsonb(c)) FROM c), '[]'::jsonb),
      'locations', COALESCE((SELECT jsonb_agg(to_jsonb(l)) FROM l), '[]'::jsonb))`, []);
  // O próximo pedido volta a ser o #1 (só se ninguém pediu neste instante).
  await sql.query(`SELECT setval(pg_get_serial_sequence('delivery_orders','id'), 1, false) WHERE NOT EXISTS (SELECT 1 FROM delivery_orders)`, []);
  // Avisa os celulares para esquecerem os pedidos de antes.
  const { settings } = await loadSettings(sql);
  await saveSettings(sql, { ...settings, resetAt: Date.now() });
  return before;
}
