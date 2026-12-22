import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS, compareFee, normalizeSettings, publicSettings } from "../shared/store.js";
import { locateBairro, pickPlace, roadKm, searchTerms } from "../server/distances.js";

const at = (name, extra = {}) => ({ lat: "-5.15", lon: "-38.10", category: "place", type: "suburb", name, ...extra });

test("conta da gasolina: 12 km, 49 km/l e R$ 6,80 dão R$ 3,33 ida e volta", () => {
  const fr = { kmPerLiter: 49, gas: 6.8 };
  assert.deepEqual(compareFee(4.99, 12, fr), { cost: 3.33, left: 1.66, level: "apertada" });
  assert.equal(compareFee(1.99, 12, fr).level, "ruim");
  assert.equal(compareFee(8.99, 12, fr).level, "boa");
});

test("ponto da loja e km ficam só na Central", () => {
  const s = normalizeSettings({ ...DEFAULT_SETTINGS, frete: { store: { lat: -5.1, lng: -38 }, kmPerLiter: 40, gas: 7, km: { centro: { km: 1.2, src: "mapa" }, x: { km: -3 } } } });
  assert.deepEqual(s.frete.km, { centro: { km: 1.2, src: "mapa" } });
  assert.equal(s.frete.store.lat, -5.1);
  assert.equal(JSON.stringify(publicSettings(s)).includes("frete"), false);
});

test("só aceita o bairro certo no mapa", () => {
  assert.ok(pickPlace("CIDADE ALTA", [at("Cidade Alta")]));
  assert.equal(pickPlace("CIDADE ALTA", [at("Cidade Alta", { category: "highway" })]), null);
  assert.equal(pickPlace("CIDADE ALTA", [at("Cidade Alta", { lat: "-3.7", lon: "-38.5" })]), null);
  assert.ok(pickPlace("ANTÔNIO HOLANDA", [at("Antônio Holanda de Oliveira")]));
  assert.equal(pickPlace("BOM JESUS", [at("Bom Jesus do Cruzeiro")], ["BOM JESUS", "BOM JESUS DO CRUZEIRO"]), null);
  assert.equal(searchTerms("FLORES (RUSSAS)").queries[0], "FLORES, RUSSAS, Ceará, Brasil");
});

test("acha pelo segundo nome e mede pelas ruas", async () => {
  const real = globalThis.fetch;
  globalThis.fetch = async (u) => ({ ok: true, json: async () => (String(u).includes("osrm") ? { code: "Ok", distances: [[0, 12040, null]] } : String(u).includes(encodeURIComponent("SÍTIO")) ? [] : [at("Gangorra")]) });
  try {
    const p = await locateBairro("SÍTIO GANGORRA", [], { wait: 0 });
    assert.deepEqual(p, { lat: -5.15, lng: -38.1 });
    assert.deepEqual(await roadKm({ lat: -5.1, lng: -38 }, [p, p]), [12, null]);
  } finally { globalThis.fetch = real; }
});
