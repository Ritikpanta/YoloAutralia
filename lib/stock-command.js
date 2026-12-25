// Stock commands for the admin command bar ("/add 3 axel brown 42"). Pure functions: the admin page parses with
// this file, and the server re-checks every number against the live sheet before writing (api/admin.js, a=stock-cmd).
// Served to the browser as /lib/stock-command.js and used by tests/stock-command.test.js.

export const SIZES = [35, 36, 37, 38, 39, 40, 41, 42, 43];
const MENS = [39, 40, 41, 42, 43];   // used when a row doesn't say which sizes it's made in

// name, aliases, syntax, what it does, examples
export const COMMANDS = [
  { name: "add", aliases: ["restock", "in", "plus", "+"], syntax: "add [qty] <shoe> <colour> <sizes> [@rate]",
    about: "Add pairs to stock. Qty is per size and defaults to 1.",
    examples: ["add 3 axel brown 42", "add 2 polo patent black 40 41 42", "add axel brown 40x2 41x3", "add 5 vista bulk", "add 4 duke black 42 @75"] },
  { name: "remove", aliases: ["sell", "sold", "rm", "minus", "take", "-"], syntax: "remove [qty] <shoe> <colour> <sizes>",
    about: "Take pairs out (a shop sale, a gift, a damaged pair). Won't go below 0.",
    examples: ["sell odin matte brown 41", "remove 2 capri cherry 42", "remove 3 essential white bulk"] },
  { name: "set", aliases: ["="], syntax: "set <qty> <shoe> <colour> <sizes>",
    about: "Set the exact count after a stocktake.",
    examples: ["set 4 monaco black 42", "set 0 hampton black 40", "set monaco black 40x1 41x2 42x3"] },
  { name: "rate", aliases: ["price", "retail"], syntax: "rate <amount> <shoe> <colour>",
    about: "Change the Retail (AUD) rate in Master Inventory (used for stock value). The website price is set in Products.",
    examples: ["rate 75 axel brown", "rate 65 retro vegan cherry"] },
  { name: "new", aliases: ["create"], syntax: "new <shoe> / <colour> [sizes] [@rate] [category]",
    about: "Add a new shoe or colour row to Master Inventory. Put / between the shoe and the colour.",
    examples: ["new Duke / Patent Tan 40x2 41x2 42 @70", "new Atlas / Grey bulk 10 @75 boots"] },
  { name: "check", aliases: ["stock", "show", "find", "s"], syntax: "check <shoe> [colour]",
    about: "Show what's in stock without changing anything.",
    examples: ["check axel", "check polo patent black"] },
  { name: "low", aliases: ["gaps", "soldout", "out"], syntax: "low",
    about: "List colourways that are sold out or missing sizes.", examples: ["low"] },
  { name: "undo", aliases: ["z"], syntax: "undo", about: "Reverse your last add, remove, set or rate.", examples: ["undo"] },
  { name: "help", aliases: ["h", "i", "?", "commands"], syntax: "help", about: "Open this list.", examples: ["help"] }
];
const BY_WORD = new Map(COMMANDS.flatMap((c) => [[c.name, c.name], ...c.aliases.map((a) => [a, c.name])]));
export const commandFor = (w) => BY_WORD.get(String(w || "").toLowerCase()) || null;

const PREFIX = /^[\s]*[/!?,.;]+\s*/;
const words = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
const titleCase = (s) => String(s).trim().replace(/\s+/g, " ").replace(/\b([a-z])/g, (m) => m.toUpperCase());

function near(a, b) { // one typo: a wrong, missing or extra letter, or two letters swapped
  if (a.length === b.length) { const d = [...a].map((c, i) => (c !== b[i] ? i : -1)).filter((i) => i >= 0);
    if (d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]]) return true; }
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++d > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return d + (a.length - i) + (b.length - j) <= 1;
}
// "blk" -> black, "pat" -> patent: same first letter, the rest in order
const abbrev = (q, w) => { if (q.length < 3 || q[0] !== w[0]) return false; let i = 0; for (const ch of w) if (ch === q[i]) i++; return i === q.length; };
const wordHits = (q, w) => w.startsWith(q) || (q.length >= 4 && near(q, w)) || abbrev(q, w);

// Find Master Inventory rows for free text like "axel pat blk" -> rows[]. Returns { rows, exact }.
export function matchRows(query, rows) {
  const q = words(query);
  if (!q.length) return { rows: [], exact: false };
  const scored = rows.map((r) => {
    const w = words(r.model + " " + r.colourway);
    if (!q.every((x) => w.some((y) => wordHits(x, y)))) return null;
    const covered = w.every((y) => q.some((x) => wordHits(x, y)));
    return { r, covered, exact: w.join(" ") === q.join(" ") };
  }).filter(Boolean);
  const exact = scored.filter((s) => s.exact);
  if (exact.length === 1) return { rows: [exact[0].r], exact: true };
  const full = scored.filter((s) => s.covered);
  if (full.length === 1) return { rows: [full[0].r], exact: true };
  return { rows: scored.map((s) => s.r), exact: false };
}

export const isSized = (r) => Object.values(r.sizes || {}).some((n) => n > 0) || !r.bulk;
const label = (r) => `${r.model} / ${r.colourway}`;
const sizeName = (s) => (s === "bulk" ? "Bulk" : "EU " + s);

// Pull qty, sizes, rate, bulk and category words out of the tokens; what's left is the shoe name.
function readTokens(toks, { cmd, categories = [] }) {
  const out = { all: false, qty: null, sizes: [], rate: null, bulk: null, category: null, base: null, name: [], errors: [] };
  const isSize = (n) => SIZES.includes(n);
  for (let i = 0; i < toks.length; i++) {
    const raw = toks[i], t = raw.toLowerCase();
    let m;
    if ((m = t.match(/^[@$](\d+(?:\.\d{1,2})?)$/))) { out.rate = +m[1]; continue; }
    if ((t === "@" || t === "rate" || t === "at") && /^\$?\d+(\.\d+)?$/.test(toks[i + 1] || "")) { out.rate = +toks[++i].replace("$", ""); continue; }
    if ((m = t.match(/^rate[:=]\$?(\d+(?:\.\d{1,2})?)$/))) { out.rate = +m[1]; continue; }
    if ((m = t.match(/^(?:eu)?(\d{2})[x×:*](\d{1,4})$/)) && isSize(+m[1])) { out.sizes.push({ size: +m[1], qty: +m[2] }); continue; }
    if ((m = t.match(/^(?:eu|size)?(\d{2})$/)) && isSize(+m[1]) && (out.name.length || t !== m[1] || out.qty !== null || cmd === "new")) { out.sizes.push({ size: +m[1], qty: null }); continue; }
    if ((t === "eu" || t === "size") && isSize(+toks[i + 1])) { out.sizes.push({ size: +toks[++i], qty: null }); continue; }
    if (t === "all" || t === "allsizes") { out.all = true; continue; }
    if ((m = t.match(/^bulk(?:[:=x×]?(\d{1,4}))?$/))) {
      if (m[1]) out.bulk = +m[1];
      else if (cmd === "new" && /^\d{1,4}$/.test(toks[i + 1] || "")) out.bulk = +toks[++i];
      else out.bulk = out.bulk ?? -1; // -1 = "the bulk column", qty comes from qty
      continue;
    }
    if ((m = t.match(/^x(\d{1,4})$/))) { out.qty = +m[1]; continue; }
    if ((m = t.match(/^(?:cat|category)[:=](.+)$/))) { out.category = m[1]; continue; }
    if ((m = t.match(/^base[:=](.+)$/))) { out.base = titleCase(m[1]); continue; }
    if (/^\d{1,4}$/.test(t)) {
      if (out.qty === null && !out.sizes.length) { out.qty = +t; continue; }
      out.errors.push(`"${raw}" isn't a size we stock (EU ${SIZES[0]}–${SIZES[SIZES.length - 1]}).`); continue;
    }
    if (cmd === "new" && categories.length) {
      const c = categories.find((c) => words(c).some((w) => w.startsWith(t) && t.length >= 4));
      if (c && out.name.length) { out.category = c; continue; }
    }
    out.name.push(raw);
  }
  return out;
}

// text -> one of:
//  { cmd:"help"|"undo"|"low" }
//  { cmd:"check", rows }
//  { cmd:"add"|"remove"|"set", row, ops:[{size, mode:"add"|"set", value}], rate? }
//  { cmd:"rate", row, rate }
//  { cmd:"new", newRow:{model, colourway, base, category, sizes, bulk, retail} }
//  { error, choices? }
export function parseCommand(text, rows, { categories = [] } = {}) {
  const body = String(text || "").replace(PREFIX, "").trim();
  if (!body) return { error: "Type a command, e.g. add 3 axel brown 42. Click i for the list." };
  const [first, ...rest] = body.split(/\s+/);
  let cmd = commandFor(first), toks = rest;
  if (!cmd && /^[+-]\d+$/.test(first)) { cmd = first[0] === "+" ? "add" : "remove"; toks = [first.slice(1), ...rest]; }
  if (!cmd) return { error: `I don't know "${first}". Try add, remove, set, rate, new, check, low, undo or help.` };
  if (["help", "undo", "low"].includes(cmd)) return { cmd };

  if (cmd === "new") return parseNew(body.slice(first.length).trim(), rows, categories);

  const t = readTokens(toks, { cmd, categories });
  if (t.errors.length) return { error: t.errors[0] };
  const query = t.name.join(" ");
  if (cmd === "check") {
    const { rows: hit } = matchRows(query, rows);
    return hit.length ? { cmd, rows: hit } : { error: query ? `No shoe matches "${query}".` : "Which shoe? e.g. check axel" };
  }
  if (!query) return { error: "Which shoe and colour? e.g. " + COMMANDS.find((c) => c.name === cmd).examples[0] };
  const { rows: hit, exact } = matchRows(query, rows);
  if (!hit.length) return { error: `No shoe matches "${query}". Check the spelling, or add it with new.` };
  if (hit.length > 1 && !exact) return { error: `"${query}" matches ${hit.length} rows. Add the colour to pick one:`, choices: hit.slice(0, 8).map(label) };
  const row = hit[0], range = row.range || MENS;
  if (t.all) range.forEach((s) => t.sizes.push({ size: s, qty: null }));
  const wrong = t.sizes.find((s) => !range.includes(s.size));
  if (wrong) return { error: `${label(row)} comes in EU ${range[0]}–${range.at(-1)}, so EU ${wrong.size} can't be used.` };

  if (cmd === "rate") {
    const rate = t.rate ?? t.qty;
    if (!(rate > 0 && rate < 100000)) return { error: "What rate? e.g. rate 75 axel brown" };
    return { cmd, row, rate };
  }
  if (t.rate !== null && !(t.rate > 0 && t.rate < 100000)) return { error: "That rate doesn't look right." };

  if (cmd === "set" && t.qty === null && !t.sizes.some((s) => s.qty !== null) && !(t.bulk > 0)) return { error: "Set it to what? e.g. set 4 monaco black 42" };
  const qty = t.qty ?? 1;
  if (!(qty >= 0 && qty <= 9999)) return { error: "That number is too big." };
  if ((cmd === "add" || cmd === "remove") && qty === 0 && !t.sizes.some((s) => s.qty)) return { error: "Nothing to change: the quantity is 0." };

  const sized = isSized(row);
  const ops = [];
  const mode = cmd === "set" ? "set" : "add", sign = cmd === "remove" ? -1 : 1;
  if (t.bulk !== null) {
    if (t.sizes.length) return { error: "Use either sizes or bulk, not both." };
    if (sized && Object.values(row.sizes).some((n) => n > 0)) return { error: `${label(row)} is counted by size. Give a size instead of bulk.` };
    const v = t.bulk > 0 ? t.bulk : qty;
    ops.push({ size: "bulk", mode, value: mode === "set" ? v : sign * v });
  } else if (!t.sizes.length) {
    if (sized) return { error: `Which size? e.g. ${cmd} ${qty} ${query} 42 (or 40x2 41x1 for several).` };
    ops.push({ size: "bulk", mode, value: mode === "set" ? qty : sign * qty });
  } else {
    if (!sized) return { error: `${label(row)} is only counted in Bulk. Leave the size out, e.g. ${cmd} ${qty} ${query}` };
    const seen = new Map();
    for (const s of t.sizes) seen.set(s.size, (s.qty ?? qty) + (mode === "add" && seen.has(s.size) ? seen.get(s.size) : 0));
    for (const [size, v] of seen) ops.push({ size, mode, value: mode === "set" ? v : sign * v });
  }
  if (ops.some((o) => Math.abs(o.value) > 9999)) return { error: "That number is too big." };
  return { cmd, row, ops, ...(t.rate !== null ? { rate: t.rate } : {}) };
}

function parseNew(body, rows, categories) {
  const ex = "e.g. new Duke / Patent Tan 40x2 41 @70";
  const parts = body.split(/\s*[/|]\s*/);
  if (parts.length < 2 || !parts[0].trim()) return { error: `Put / between the shoe and the colour, ${ex}` };
  const model = titleCase(parts[0].replace(/["']/g, ""));
  const toks = parts.slice(1).join(" ").replace(/["']/g, "").split(/\s+/).filter(Boolean);
  const t = readTokens(toks, { cmd: "new", categories });
  if (t.errors.length) return { error: t.errors[0] };
  if (t.all) MENS.forEach((s) => t.sizes.push({ size: s, qty: null }));
  const colourway = titleCase(t.name.join(" "));
  if (!colourway) return { error: `What colour? ${ex}` };
  if (!/^[\p{L}\p{N} .&()'-]{1,60}$/u.test(model) || !/^[\p{L}\p{N} .&()'-]{1,60}$/u.test(colourway)) return { error: "Keep names to letters, numbers and spaces." };
  if (rows.some((r) => words(r.model).join(" ") === words(model).join(" ") && words(r.colourway).join(" ") === words(colourway).join(" ")))
    return { error: `${model} / ${colourway} is already in the sheet. Use add instead.` };
  if (t.sizes.length && t.bulk > 0) return { error: "Use either sizes or bulk, not both." };
  if (t.rate !== null && !(t.rate > 0 && t.rate < 100000)) return { error: "That rate doesn't look right." };
  const same = rows.filter((r) => words(r.model).join(" ") === words(model).join(" "));
  let category = t.category ? categories.find((c) => c === t.category) || categories.find((c) => words(c).some((w) => w.startsWith(words(t.category)[0] || "~"))) : null;
  if (t.category && !category) return { error: `Category "${t.category}" isn't one of: ${categories.join(", ")}.` };
  category ||= same[0]?.category || "";
  if (!category && categories.length) return { error: `Which category? Add one of: ${categories.map((c) => words(c)[0]).join(", ")}.` };
  const sizes = Object.fromEntries(SIZES.map((s) => [s, 0]));
  for (const s of t.sizes) sizes[s.size] += s.qty ?? t.qty ?? 1;
  const base = t.base || titleCase(colourway.split(" ").pop());
  const retail = t.rate ?? same.find((r) => r.retail)?.retail ?? null;
  return { cmd: "new", newRow: { model, colourway, base, category, sizes, bulk: t.bulk > 0 ? t.bulk : 0, retail } };
}

// Human summary of a parsed change before it's sent, e.g. "Axel / Brown: +3 EU 42"
export function describe(p) {
  if (p.cmd === "rate") return `${label(p.row)}: rate → A$${p.rate}`;
  if (p.cmd === "new") {
    const n = p.newRow, s = SIZES.filter((x) => n.sizes[x]).map((x) => `EU ${x}×${n.sizes[x]}`).join(", ");
    return `New row ${n.model} / ${n.colourway} (${n.category || "no category"})${s ? ": " + s : n.bulk ? `: Bulk ${n.bulk}` : ""}${n.retail ? ` @ A$${n.retail}` : ""}`;
  }
  return `${label(p.row)}: ${p.ops.map((o) => `${o.mode === "set" ? "=" : o.value > 0 ? "+" : ""}${o.value} ${sizeName(o.size)}`).join(", ")}${p.rate ? ` · rate A$${p.rate}` : ""}`;
}

// Suggestions for the autocomplete while typing.
export function suggest(text, rows) {
  const m = String(text || "").match(/^([\s/!?,.;]*)(\S*)(\s*)(.*)$/);
  const [, pre, word, gap, rest] = m;
  if (!gap) {
    const w = word.toLowerCase();
    return COMMANDS.filter((c) => !w || c.name.startsWith(w) || c.aliases.some((a) => a.startsWith(w) && a.length > 1))
      .map((c) => ({ insert: `${pre || "/"}${c.name} `, title: c.name, hint: c.syntax, about: c.about }));
  }
  const cmd = commandFor(word);
  if (!cmd || ["help", "undo", "low", "new"].includes(cmd)) return [];
  const toks = rest.split(/\s+/).filter(Boolean);
  const nameToks = toks.filter((t) => !/^[@$x]?\d|^(eu|size|bulk|all|rate)/i.test(t));
  if (!nameToks.length) return [];
  const lastIsName = toks.length && toks[toks.length - 1] === nameToks[nameToks.length - 1] && !/\s$/.test(rest);
  if (!lastIsName) return [];
  const { rows: hit } = matchRows(nameToks.join(" "), rows);
  const keep = toks.filter((t) => !nameToks.includes(t));
  return hit.slice(0, 7).map((r) => ({
    insert: `${pre}${word} ${[...keep, r.model.toLowerCase(), r.colourway.toLowerCase()].join(" ")} `,
    title: label(r),
    hint: isSized(r) ? SIZES.map((s) => `${s}:${r.sizes[s] || 0}`).join("  ") : `Bulk ${r.bulk}`
  }));
}
