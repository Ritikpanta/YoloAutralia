import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommand, matchRows, suggest, describe } from "../lib/stock-command.js";

const z = { 39: 0, 40: 0, 41: 0, 42: 0, 43: 0 };
const rows = [
  { rowNumber: 2, model: "Axel", colourway: "Penny Black", sizes: { ...z, 40: 2 }, bulk: 0, retail: 70, category: "Loafers & Dress" },
  { rowNumber: 3, model: "Axel", colourway: "Patent Black", sizes: { ...z, 41: 3 }, bulk: 0, retail: 70, category: "Loafers & Dress" },
  { rowNumber: 4, model: "Axel", colourway: "Brown", sizes: { ...z, 42: 1 }, bulk: 0, retail: 70, category: "Loafers & Dress" },
  { rowNumber: 5, model: "Axel", colourway: "Patent Brown", sizes: { ...z, 39: 1 }, bulk: 0, retail: 70, category: "Loafers & Dress" },
  { rowNumber: 6, model: "Vista", colourway: "Vista", sizes: { ...z }, bulk: 19, retail: 60, category: "Sneakers" },
  { rowNumber: 7, model: "Zane Zipper", colourway: "Black", sizes: { ...z }, bulk: 4, retail: 75, category: "Boots" }
];
const categories = ["Loafers & Dress", "Sneakers", "Boots"];
const p = (t) => parseCommand(t, rows, { categories });

test("add with qty, shoe, colour and size; any prefix", () => {
  for (const t of ["/add 3 axel brown 42", ",add 3 axel brown 42", "!add 3 axel brown eu42", "add 3 axel brown size 42", "+3 axel brown 42"]) {
    const r = p(t);
    assert.equal(r.cmd, "add", t); assert.equal(r.row.rowNumber, 4, t);
    assert.deepEqual(r.ops, [{ size: 42, mode: "add", value: 3 }], t);
  }
});

test("several sizes, per-size quantities, rate", () => {
  assert.deepEqual(p("add 2 axel penny black 40 41").ops.map((o) => [o.size, o.value]), [[40, 2], [41, 2]]);
  assert.deepEqual(p("add axel brown 40x2 41x3").ops.map((o) => [o.size, o.value]), [[40, 2], [41, 3]]);
  assert.equal(p("add 4 axel brown 42 @75").rate, 75);
  assert.equal(p("add 1 axel brown all").ops.length, 5);
});

test("remove, sell default to 1; set needs a number", () => {
  assert.deepEqual(p("sell axel brown 42").ops, [{ size: 42, mode: "add", value: -1 }]);
  assert.deepEqual(p("set 0 axel brown 42").ops, [{ size: 42, mode: "set", value: 0 }]);
  assert.match(p("set axel brown 42").error, /Set it to what/);
});

test("bulk rows and sized rows are kept apart", () => {
  assert.deepEqual(p("add 5 vista").ops, [{ size: "bulk", mode: "add", value: 5 }]);
  assert.deepEqual(p("add 5 vista bulk").ops, [{ size: "bulk", mode: "add", value: 5 }]);
  assert.match(p("add 5 vista 42").error, /only counted in Bulk/);
  assert.match(p("add 2 axel brown").error, /Which size/);
});

test("matching: full name wins, otherwise asks", () => {
  assert.equal(matchRows("axel brown", rows).rows[0].rowNumber, 4);
  assert.equal(matchRows("axel pat brn", rows).rows.length, 1);
  assert.equal(matchRows("zane blk", rows).rows[0].rowNumber, 7);
  const amb = p("add 1 axel black 40");
  assert.match(amb.error, /matches 2 rows/); assert.equal(amb.choices.length, 2);
  assert.match(p("add 1 axle brown 42").error ?? "", /^$/); // one typo is fine
  assert.match(p("add 1 nonsense 42").error, /No shoe matches/);
});

test("rate, check, new", () => {
  assert.equal(p("rate 75 axel brown").rate, 75);
  assert.equal(p("check axel").rows.length, 4);
  const n = p("new Duke / Patent Tan 40x2 41 @70 loafers");
  assert.deepEqual(n.newRow, { model: "Duke", colourway: "Patent Tan", base: "Tan", category: "Loafers & Dress", sizes: { 35: 0, 36: 0, 37: 0, 38: 0, ...z, 40: 2, 41: 1 }, bulk: 0, retail: 70 });
  const b = p("new zane zipper / grey bulk 6");
  assert.equal(b.newRow.category, "Boots"); assert.equal(b.newRow.bulk, 6); assert.equal(b.newRow.retail, 75);
  assert.match(p("new Axel / Brown 42").error, /already in the sheet/);
  assert.match(p("new Duke Tan 42").error, /Put \//);
  assert.match(p("new Kite / Red 42").error, /Which category/);
});

test("errors are friendly; suggestions complete names", () => {
  assert.match(p("dance").error, /don't know/);
  assert.match(p("add 3 axel brown 45").error, /isn't a size/);
  assert.equal(suggest("/ad", rows)[0].title, "add");
  assert.equal(suggest("/add 3 axel bro", rows)[0].insert, "/add 3 axel brown ");
  assert.equal(describe(p("add axel brown 40x2 41x3")), "Axel / Brown: +2 EU 40, +3 EU 41");
});

test("sizes follow the shoe: women's rows take 35 to 39, men's rows don't", () => {
  const w = [{ rowNumber: 2, model: "Series", colourway: "Series 001 White And Tan", sizes: { 35: 1, 36: 1, 37: 1, 38: 0, 39: 0 }, range: [35, 36, 37, 38, 39], bulk: 0, retail: 60, category: "Sneakers" }];
  assert.deepEqual(parseCommand("add 1 series white tan all", w).ops.map((o) => o.size), [35, 36, 37, 38, 39]);
  assert.deepEqual(parseCommand("add 2 series white tan 38", w).ops, [{ size: 38, mode: "add", value: 2 }]);
  assert.match(p("add 1 axel brown 36").error, /EU 39–43/);
});
