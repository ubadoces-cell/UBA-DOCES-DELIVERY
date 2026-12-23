import { neon } from "@neondatabase/serverless";

// Banco exclusivo do UBA Delivery. Não compartilha tabelas nem credenciais
// com UBA Controles, Link Perfil ou Revendedores.
let override = null;
// Só para testes locais (scripts/dev.mjs): troca o Neon por um Postgres em memória.
export function useDatabaseForDev(sql) { override = sql; }

export function database() {
  if (override) return override;
  const url = String(process.env.DELIVERY_DATABASE_URL || process.env.DELIVERY_DATABASE_DATABASE_URL || process.env.DATABASE_URL || "").trim();
  if (!url) {
    throw Object.assign(new Error("O sistema ainda está sendo ligado. Tente de novo daqui a pouco."), { statusCode: 503 });
  }
  return neon(url);
}

let schemaReady = null;
export function ensureSchema(sql) {
  if (!schemaReady) {
    const create = async () => {
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_settings (
        id INTEGER PRIMARY KEY,
        data JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`, []);
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_orders (
        id SERIAL PRIMARY KEY,
        token TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'novo',
        customer JSONB NOT NULL,
        items JSONB NOT NULL,
        subtotal NUMERIC(10,2) NOT NULL,
        fee NUMERIC(10,2) NOT NULL,
        total NUMERIC(10,2) NOT NULL,
        payment JSONB NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        history JSONB NOT NULL DEFAULT '[]'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS pix JSONB`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS driver_id TEXT`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS collected JSONB`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS promo TEXT NOT NULL DEFAULT ''`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS credit_used NUMERIC(10,2) NOT NULL DEFAULT 0`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS change_credit NUMERIC(10,2) NOT NULL DEFAULT 0`, []);
      // Pagamento na chegada: arrived_at = entregador chegou; pay_stage = aguardando | cliente_pagou | confirmado | nao_pagou.
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS arrived_at TIMESTAMPTZ`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS pay_stage TEXT`, []);
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS pay_stage_at TIMESTAMPTZ`, []);
      // Entregador tocou em "Aceitar pedido": é a entrega atual dele (uma por vez).
      await sql.query(`ALTER TABLE delivery_orders ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ`, []);
      await sql.query(`CREATE INDEX IF NOT EXISTS delivery_orders_pix_idx ON delivery_orders((pix->>'qrId'))`, []);
      await sql.query(`CREATE INDEX IF NOT EXISTS delivery_orders_created_idx ON delivery_orders(created_at DESC)`, []);
      // Crédito do troco por cliente (chave = DDD + últimos 8 dígitos do WhatsApp). Saldo = soma de amount.
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_credits_ledger (
        id SERIAL PRIMARY KEY,
        phone_key TEXT NOT NULL,
        amount NUMERIC(10,2) NOT NULL,
        order_id INTEGER,
        kind TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`, []);
      await sql.query(`CREATE INDEX IF NOT EXISTS delivery_credits_phone_idx ON delivery_credits_ledger(phone_key)`, []);
      // Cada pedido gera no máximo um lançamento de cada tipo (troco, uso, ajuste): é isso que torna tudo idempotente.
      await sql.query(`CREATE UNIQUE INDEX IF NOT EXISTS delivery_credits_order_kind_idx ON delivery_credits_ledger(order_id, kind) WHERE order_id IS NOT NULL`, []);
      // Última posição de cada entregador (app aberto), para o mapa da Central.
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_driver_locations (
        driver_id TEXT PRIMARY KEY,
        lat DOUBLE PRECISION NOT NULL,
        lng DOUBLE PRECISION NOT NULL,
        acc REAL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`, []);
      // Cópia do que foi apagado em "Começar do zero".
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_backups (
        id SERIAL PRIMARY KEY,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        data JSONB NOT NULL
      )`, []);
      // Senha da Central trocada em Configurações (só o hash) e contagem de senhas erradas.
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_admin (
        id INTEGER PRIMARY KEY,
        salt TEXT NOT NULL,
        hash TEXT NOT NULL,
        env_mark TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`, []);
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_login_fails (
        ip TEXT PRIMARY KEY,
        fails INTEGER NOT NULL,
        since TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`, []);
      // Avisos no celular da Central: as chaves (uma linha só) e os aparelhos que ligaram.
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_push_keys (
        id INTEGER PRIMARY KEY,
        public_key TEXT NOT NULL,
        private_key TEXT NOT NULL
      )`, []);
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_push_subs (
        endpoint TEXT PRIMARY KEY,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_ok_at TIMESTAMPTZ
      )`, []);
      // Fotos dos sabores adicionados pela Central (JPEG em base64).
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_photos (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )`, []);
      // Movimento do site: só contagem por dia e etapa, sem nenhum dado do cliente.
      await sql.query(`CREATE TABLE IF NOT EXISTS delivery_steps (
        day DATE NOT NULL,
        step TEXT NOT NULL,
        n INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (day, step)
      )`, []);
    };
    // Duas aberturas ao mesmo tempo podem criar a mesma tabela: quem perdeu tenta de novo e já encontra pronta.
    const raced = (error) => ["23505", "42P07", "42710"].includes(error?.code);
    schemaReady = create().catch((error) => { if (raced(error)) return create(); throw error; })
      .catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}
