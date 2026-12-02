import { test } from "node:test";
import assert from "node:assert/strict";
import { buildInsights, storeHealth } from "../lib/insights.js";

const day = 86400_000, ago = (n) => new Date(Date.now() - n * day).toISOString();
const row = (label, sizes, extra = {}) => ({ label, model: label.split(" ")[0], colourway: "x", sizes, bulk: 0, sized: true, live: true,
  total: Object.values(sizes).reduce((a, b) => a + b, 0), sold: 0, soldAll90: 0, ...extra });
const live = { payments: true, testMode: false, webhook: true, gst: true, sheet: true };

test("set-up problems come first", () => {
  const i = buildInsights({ orders: [], rows: [], days: 30, health: storeHealth({}), freeOver: 150 });
  assert.equal(i[0].level, "urgent"); assert.match(i[0].title, /can't pay/);
});

test("reorder a fast seller, flag sold-out and size gaps; nothing invented without data", () => {
  const rows = [row("Eden Black", { 39: 0, 40: 1, 41: 0, 42: 1, 43: 0 }, { sold: 9 }), row("Volt Tan", { 39: 0, 40: 0, 41: 0, 42: 0, 43: 0 }),
    row("Axel Brown", { 39: 0, 40: 3, 41: 3, 42: 3, 43: 3 }), row("Odin Black", { 39: 0, 40: 2, 41: 2, 42: 2, 43: 2 })];
  const i = buildInsights({ orders: [], rows, days: 30, health: live, freeOver: 150 });
  assert.ok(i.some((x) => x.title === "Reorder Eden Black" && x.level === "urgent"));
  assert.ok(i.some((x) => /1 colourway sold out/.test(x.title)));
  assert.ok(i.some((x) => /EU 39 is missing in 4 of 4/.test(x.title)));
  assert.ok(!i.some((x) => /no sales in 90 days|faster than you stock/.test(x.title)));
});

test("broken orders are urgent; all-clear when nothing is wrong", () => {
  const o = { when: ago(2), items: [{ qty: 1, label: "Eden Black", size: 42 }], total: 102, stock: "FAILED — update stock by hand", notes: "" };
  assert.ok(buildInsights({ orders: [o], rows: [], days: 30, health: live, freeOver: 150 }).some((x) => x.level === "urgent" && /stock check/.test(x.title)));
  const okay = buildInsights({ orders: [{ ...o, stock: "yes" }], rows: [], days: 30, health: live, freeOver: 150 });
  assert.equal(okay[0].level, "ok");
});
