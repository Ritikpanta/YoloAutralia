import test from "node:test";
import assert from "node:assert/strict";
import PRODUCTS from "../lib/catalog.js";
import { searchProducts, colourInQuery } from "../lib/search.js";
const names = (q) => searchProducts(PRODUCTS, q).map((p) => p.name);

test("search by name, part of a name and plural", () => {
  assert.deepEqual(names("Chelsea"), ["Atlas Chelsea Boot", "Glock Chelsea Boot", "Chunky Chelsea Boot"]);
  assert.deepEqual(names("glock"), ["Glock Chelsea Boot"]);
  assert.ok(names("ser").includes("Series 001"));
  assert.deepEqual(names("series 001"), ["Series 001"]);
});
test("search by colour and category together", () => {
  const r = searchProducts(PRODUCTS, "brown loafers");
  assert.ok(r.length > 3);
  assert.ok(r.every((p) => p.category === "loafers" || /loafer/i.test(p.name)));
  assert.equal(colourInQuery(PRODUCTS, "brown loafers"), "Brown");
  assert.equal(colourInQuery(PRODUCTS, "chelsea"), null);
  assert.deepEqual(names("gray sneakers"), names("grey sneakers"));
});
test("name matches come first, blank shows all, nonsense shows none", () => {
  assert.equal(names("penny").length, 3);
  assert.equal(names("  ").length, PRODUCTS.length);
  assert.equal(names("shoes").length, PRODUCTS.length);
  assert.deepEqual(names("zzzz"), []);
  assert.deepEqual(names("<script>"), []);
});
