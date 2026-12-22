import test from "node:test";
import assert from "node:assert/strict";
import { STORE_WHATSAPP, withStoreDefaults } from "../server/settings.js";

test("WhatsApp da loja entra só quando o campo está vazio", () => {
  assert.equal(withStoreDefaults({ whatsapp: "" }).whatsapp, STORE_WHATSAPP);
  assert.equal(withStoreDefaults({ whatsapp: "5588911112222" }).whatsapp, "5588911112222");
});

test("Pix da loja: padrão só com o campo vazio e nunca na configuração pública", async () => {
  const { STORE_PIX } = await import("../server/settings.js");
  const { DEFAULT_SETTINGS, isPixCode, normalizeSettings, publicSettings } = await import("../shared/store.js");
  const s = normalizeSettings(withStoreDefaults(DEFAULT_SETTINGS));
  assert.equal(s.pixKey, STORE_PIX); // o código não pode ser cortado nem mudar uma letra
  assert.equal(isPixCode(s.pixKey), true); assert.equal(isPixCode("88996287417"), false);
  assert.equal(publicSettings(s).pixKey, "");
  assert.equal(withStoreDefaults({ pixKey: "minha-chave" }).pixKey, "minha-chave");
});
