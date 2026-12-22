import test from "node:test";
import assert from "node:assert/strict";
import { STORE_WHATSAPP, withStoreDefaults } from "../server/settings.js";

test("WhatsApp da loja entra só quando o campo está vazio", () => {
  assert.equal(withStoreDefaults({ whatsapp: "" }).whatsapp, STORE_WHATSAPP);
  assert.equal(withStoreDefaults({ whatsapp: "5588911112222" }).whatsapp, "5588911112222");
});
