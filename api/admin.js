// /api/admin?a=...  The store admin. Google sign-in only, for emails in ADMIN_EMAILS.
// Every action except config/login checks the admin cookie AND that the email is still on the list.
//   GET  config | me | dashboard?days=30 | orders | inventory | products | customers | log
//   GET  promotions | promo-codes
//   POST login {credential} | logout | inventory {changes:[{rowNumber,size,value}]} | product {product, hidden}
//        promotions {sale:{active,name,items:{slug:price}}, hero:{slug,number,label}, prices:{slug:normalPrice}}
import { ADMIN_COOKIE, authConfigured, makeSession, adminFrom, cookie, clearCookie, sameOrigin, verifyGoogleIdToken, isAdminEmail,
  adminEmails, tooManyTries, noteTry } from "../lib/auth.js";
import { sheetsConfigured, readInventory, readOrders, setInventoryCells, readTab, appendRows, ensureTab, insertInventoryRow, setOrderTracking } from "../lib/sheets.js";
import { orderNo, publicOrder, STATUSES, CARRIERS } from "../lib/orders.js";
import { sendEmail, statusEmail } from "../lib/notify.js";
import { allProducts, cleanProduct, saveProduct } from "../lib/catalog-live.js";
import { promotionsFor, cleanPromotions, savePromotions } from "../lib/promotions.js";
import { listCustomers, findCustomer, saveCustomer } from "../lib/customers.js";
import { hashPassword } from "../lib/auth.js";
import crypto from "node:crypto";
import { SHOP, sizesFor, ALL_SIZES as SIZES } from "../lib/shop-config.js";
import { buildInsights, storeHealth } from "../lib/insights.js";
import { stripe } from "../lib/stripe.js";
import { listPromoCodes, cleanPromoInput, createPromoCode, setPromoActive, promoText } from "../lib/promo-codes.js";

// Ask Stripe whether the checkout settings actually work (not just whether they exist). Cached for a minute.
let stripeCache = { at: 0, issues: [] };
async function stripeIssues() {
  if (Date.now() - stripeCache.at < 60_000) return stripeCache.issues;
  const issues = [], key = String(process.env.STRIPE_SECRET_KEY || ""), gst = String(process.env.STRIPE_GST_RATE_ID || ""), wh = String(process.env.STRIPE_WEBHOOK_SECRET || "");
  const clean = (m) => String(m || "").replace(/^Stripe [^:]+: /, "");
  if (key) {
    if (!/^(sk|rk)_(test|live)_[A-Za-z0-9]+$/.test(key)) issues.push(["STRIPE_SECRET_KEY isn't in the right format", "It should start with sk_test_ or sk_live_ with no quotes, spaces or line breaks. Remove it on Vercel, add it again, and redeploy."]);
    else { try { await stripe("balance", null, "GET"); } catch (e) { issues.push(["Stripe rejected the secret key", clean(e.message) + " Copy the Secret key again from Stripe → Developers → API keys."]); } }
  }
  if (gst) {
    if (!/^txr_[A-Za-z0-9]+$/.test(gst)) issues.push(["STRIPE_GST_RATE_ID isn't in the right format", `It should look like txr_… with no quotes (it currently starts with "${gst.slice(0, 5)}"). Checkout fails until this is fixed or removed.`]);
    else if (key && !issues.length) {
      try { const r = await stripe(`tax_rates/${gst}`, null, "GET"); if (!r.active || !r.inclusive || Number(r.percentage) !== 10) issues.push(["The GST tax rate in Stripe isn't 10% inclusive and active", "Create a new one (10%, inclusive, Australia) and put its txr_ id in STRIPE_GST_RATE_ID."]); }
      catch (e) { issues.push(["Stripe can't find the GST tax rate", clean(e.message) + " The txr_ id must come from the same Stripe account (test or live) as the secret key."]); }
    }
  }
  if (wh && !/^whsec_[A-Za-z0-9]+$/.test(wh)) issues.push(["STRIPE_WEBHOOK_SECRET isn't in the right format", "It should start with whsec_ with no quotes. Paid orders won't be recorded until it's fixed."]);
  stripeCache = { at: Date.now(), issues };
  return issues;
}

const LOG_TAB = "Admin Log";
const LOG_H = ["Time (Sydney)", "Admin", "Action", "Details"];
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Robots-Tag": "noindex, nofollow", ...headers }
});
const sydney = () => new Date().toLocaleString("en-AU", { timeZone: "Australia/Sydney", hour12: false });
async function audit(admin, action, details) {
  try { await ensureTab(LOG_TAB, LOG_H); await appendRows(LOG_TAB, [[sydney(), admin.email, action, String(details).slice(0, 45000)]]); }
  catch (e) { console.error("admin log failed", e); }
}

// "25/11/2026, 14:03:11" (en-AU, Sydney) -> Date
function parseSydney(s) {
  const m = String(s || "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4}),?\s*(\d{1,2}):(\d{2})/);
  return m ? new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5])) : null;
}
const dayKey = (d) => d.toISOString().slice(0, 10);

function cleanOrders(rows) {
  return rows.filter((o) => o["Stripe session"] && !String(o["Stripe session"]).includes("(stock)")).map((o) => {
    const when = parseSydney(o["Date (Sydney)"]);
    const items = String(o.Items || "").split(/;\s*/).filter(Boolean).map((t) => {
      const m = t.match(/^(\d+)×\s*(.+?)\s+EU(\d+)$/);
      return m ? { qty: +m[1], label: m[2], size: +m[3] } : { qty: 1, label: t, size: null };
    });
    return { when: when ? when.toISOString() : null, date: String(o["Date (Sydney)"] || ""), session: String(o["Stripe session"]), name: String(o.Name || ""),
      email: String(o.Email || ""), phone: String(o.Phone || ""), shipTo: String(o["Ship to"] || ""), items, itemsText: String(o.Items || ""),
      total: Number(o["Total (AUD)"]) || 0, stock: String(o["Stock updated"] || ""), notes: String(o.Notes || ""),
      orderNo: String(o["Order no."] || orderNo(o["Stripe session"])), status: String(o.Status || "Processing"), carrier: String(o.Carrier || ""),
      tracking: String(o["Tracking no."] || ""), updated: String(o["Status updated"] || "") };
  });
}

// Which product (and colour) on the website sells each Master Inventory row.
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();
function linkRows(invRows, products) {
  return invRows.map((r) => {
    let prod = null, colour = null;
    for (const p of products) {
      const c = (p.colourways || []).find((x) => x.sheet && same(x.sheet.model, r.model) && same(x.sheet.colourway, r.colourway));
      if (c) { prod = p; colour = c; break; }
      if (!prod && p.sheetRow && same(p.sheetRow.model, r.model) && same(p.sheetRow.colourway, r.colourway)) prod = p;
    }
    const sized = Object.values(r.sizes).some((n) => n > 0) || r.bulk === 0;
    const total = sized ? SIZES.reduce((a, s) => a + (r.sizes[s] || 0), 0) : r.bulk;
    const price = prod ? (Number(prod.sale) > 0 ? Number(prod.sale) : Number(prod.price) || 0) : 0;
    return { rowNumber: r.rowNumber, model: r.model, colourway: r.colourway, sizes: r.sizes, range: sizesFor(prod, colour), bulk: r.bulk, sized, total, retail: r.retail, sheetCategory: r.category,
      label: `${r.model} ${r.colourway}`, price, live: Boolean(prod && !prod.hidden),
      product: prod ? { slug: prod.slug, name: prod.name, category: prod.category, image: prod.cutout || prod.images?.[0] || "", hidden: Boolean(prod.hidden),
        colour: colour ? colour.name : null, hex: colour?.hex || null, saleLabel: (prod.name + (colour ? " " + colour.name : "")).toLowerCase() } : null };
  });
}

// Period buckets: days up to a month, weeks up to a quarter, months beyond.
function buckets(from, now, days) {
  const unit = days <= 31 ? "day" : days <= 92 ? "week" : "month";
  const keyOf = (d) => {
    if (unit === "day") return dayKey(d);
    if (unit === "month") return d.toISOString().slice(0, 7);
    const m = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
    return dayKey(m);
  };
  const map = new Map();
  for (let d = new Date(from); d <= now; d = new Date(d.getTime() + 86400_000)) { const k = keyOf(d); if (!map.has(k)) map.set(k, { key: k, revenue: 0, orders: 0, units: 0 }); }
  return { unit, keyOf, map };
}

async function dashboard(days) {
  const [orders, inv, products] = await Promise.all([readOrders().then(cleanOrders), readInventory(), allProducts({ fresh: true })]);
  const now = new Date(); const from = new Date(now.getTime() - days * 86400_000);
  const prevFrom = new Date(from.getTime() - days * 86400_000);
  const inRange = orders.filter((o) => o.when && new Date(o.when) >= from);
  const prev = orders.filter((o) => o.when && new Date(o.when) >= prevFrom && new Date(o.when) < from);
  const last90 = orders.filter((o) => o.when && now - new Date(o.when) <= 90 * 86400_000);
  const sum = (a) => a.reduce((s, o) => s + o.total, 0);
  const units = (a) => a.reduce((s, o) => s + o.items.reduce((n, i) => n + i.qty, 0), 0);

  const { unit, keyOf, map } = buckets(from, now, days);
  for (const o of inRange) { const b = map.get(keyOf(new Date(o.when))); if (b) { b.revenue += o.total; b.orders += 1; b.units += o.items.reduce((n, i) => n + i.qty, 0); } }

  const top = new Map();
  for (const o of inRange) for (const i of o.items) { const t = top.get(i.label) || { label: i.label, units: 0 }; t.units += i.qty; top.set(i.label, t); }
  const sizeMix = Object.fromEntries(SIZES.map((s) => [s, 0]));
  for (const o of inRange) for (const i of o.items) if (sizeMix[i.size] != null) sizeMix[i.size] += i.qty;

  // stock, with what each row sold
  const rows = linkRows(inv.rows, products);
  const soldIn = (list, row) => row.product ? list.reduce((n, o) => n + o.items.filter((i) => i.label.toLowerCase() === row.product.saleLabel).reduce((m, i) => m + i.qty, 0), 0) : 0;
  for (const r of rows) { r.sold = soldIn(inRange, r); r.soldAll90 = soldIn(last90, r); }

  let pairs = 0, retail = 0; const low = [], out = [];
  const stockBySize = Object.fromEntries(SIZES.map((s) => [s, 0]));
  const cats = new Map();
  for (const r of rows) {
    pairs += r.total; retail += r.total * r.price;
    if (r.sized) for (const s of SIZES) stockBySize[s] += r.sizes[s] || 0;
    const cat = r.product?.category || "unlinked";
    const c = cats.get(cat) || { category: cat, pairs: 0, value: 0, colourways: 0 }; c.pairs += r.total; c.value += r.total * r.price; c.colourways += 1; cats.set(cat, c);
    if (r.total === 0) out.push({ model: r.model, colourway: r.colourway });
    else if (r.sized) { const thin = r.range.filter((s) => !r.sizes[s]); if (thin.length) low.push({ model: r.model, colourway: r.colourway, missing: thin, left: r.total }); }
    else if (r.total <= 2) low.push({ model: r.model, colourway: r.colourway, missing: [], left: r.total });
  }
  const health = storeHealth();
  let stripeProblems = [];
  try { stripeProblems = await stripeIssues(); } catch (e) { console.error("stripe check failed", e); }
  health.stripeOk = health.payments && !stripeProblems.length;
  return {
    days, unit, health, currency: "AUD", freeOver: SHOP.shipping.freeOver,
    kpis: {
      revenue: sum(inRange), revenuePrev: sum(prev), orders: inRange.length, ordersPrev: prev.length,
      aov: inRange.length ? sum(inRange) / inRange.length : 0, units: units(inRange), unitsPrev: units(prev),
      stockPairs: pairs, stockRetail: Math.round(retail), products: products.filter((p) => !p.hidden).length, hidden: products.filter((p) => p.hidden).length,
      colourways: rows.length, soldOut: out.length, allTimeOrders: orders.length, allTimeRevenue: sum(orders)
    },
    series: [...map.values()], top: [...top.values()].sort((a, b) => b.units - a.units).slice(0, 8), sizeMix, stockBySize,
    categories: [...cats.values()].sort((a, b) => b.pairs - a.pairs),
    stock: rows.map(({ product, ...r }) => ({ ...r, name: product?.name || null, category: product?.category || null, image: product?.image || "", hex: product?.hex || null })),
    insights: [...stripeProblems.map(([title, detail]) => ({ level: "urgent", title, detail, view: null })),
      ...buildInsights({ orders, rows, days, health, freeOver: SHOP.shipping.freeOver })].filter((i, n, all) => !(i.level === "ok" && all.some((x) => x.level === "urgent"))).slice(0, 10),
    low: low.slice(0, 40), out: out.slice(0, 40), recent: [...orders].sort((a, b) => String(b.when).localeCompare(String(a.when))).slice(0, 8)
  };
}

// The command bar (/add 3 axel brown 42). The page parses the text; here every change is applied to the numbers in the
// sheet right now (not the ones the page saw), so a web sale in between is never overwritten.
//   { text, ops:[{rowNumber, model, colourway, size: 39..43|"bulk", mode:"add"|"set", value}], rate:{rowNumber, model, colourway, value}, newRow }
class CmdError extends Error {}
async function stockCommand(admin, b) {
  const text = String(b.text || "").slice(0, 300);
  const inv = await readInventory();
  const find = (ref) => {
    const byNum = inv.rows.find((r) => r.rowNumber === Number(ref?.rowNumber));
    if (byNum && same(byNum.model, ref.model) && same(byNum.colourway, ref.colourway)) return byNum;
    const byName = inv.rows.find((r) => same(r.model, ref?.model) && same(r.colourway, ref?.colourway));
    if (!byName) throw new CmdError(`${ref?.model} / ${ref?.colourway} isn't in Master Inventory any more. Refresh the page.`);
    return byName;
  };
  const summary = (r) => ({ rowNumber: r.rowNumber, model: r.model, colourway: r.colourway, sizes: r.sizes, bulk: r.bulk, retail: r.retail });

  if (b.newRow) {
    const n = b.newRow, clean = (v) => String(v || "").trim().slice(0, 60);
    const f = { model: clean(n.model), colourway: clean(n.colourway), base: clean(n.base), category: clean(n.category),
      sizes: Object.fromEntries(SIZES.map((s) => [s, Math.floor(Number(n.sizes?.[s]) || 0)])), bulk: Math.floor(Number(n.bulk) || 0),
      retail: Number(n.retail) > 0 ? Math.round(Number(n.retail) * 100) / 100 : null };
    if (!f.model || !f.colourway) throw new CmdError("A new row needs a shoe name and a colour.");
    if ([...Object.values(f.sizes), f.bulk].some((v) => v < 0 || v > 9999) || (f.retail && f.retail > 99999)) throw new CmdError("One of the numbers isn't valid.");
    if (inv.rows.some((r) => same(r.model, f.model) && same(r.colourway, f.colourway))) throw new CmdError(`${f.model} / ${f.colourway} is already in the sheet.`);
    if (inv.rows.length < 2) throw new CmdError("Master Inventory needs at least two rows before rows can be added here.");
    const lastData = inv.rows[inv.rows.length - 1].rowNumber;
    const sameModel = inv.rows.filter((r) => same(r.model, f.model)), sameCat = inv.rows.filter((r) => same(r.category, f.category));
    let after = (sameModel.at(-1) || sameCat.at(-1) || inv.rows.at(-1)).rowNumber;
    if (after >= lastData) after = lastData - 1; // stay inside the TOTAL row's SUM range
    const rowNumber = await insertInventoryRow(after, f);
    const sizesTxt = SIZES.filter((s) => f.sizes[s]).map((s) => `EU${s}×${f.sizes[s]}`).join(", ") || (f.bulk ? `Bulk ${f.bulk}` : "no stock yet");
    await audit(admin, "Stock command", `${text} → added row ${rowNumber}: ${f.model} / ${f.colourway} (${f.category}) ${sizesTxt}${f.retail ? ` @ A$${f.retail}` : ""}`);
    return { ok: true, added: { ...f, rowNumber }, reload: true };
  }

  const cells = [], lines = [], changes = [], touched = new Map();
  const ops = Array.isArray(b.ops) ? b.ops.slice(0, 20) : [];
  for (const o of ops) {
    const row = find(o); touched.set(row.rowNumber, row);
    const bulk = o.size === "bulk", size = Number(o.size);
    if (!bulk && !SIZES.includes(size)) throw new CmdError(`EU ${o.size} isn't a size column.`);
    const col = bulk ? inv.cols.bulk : inv.cols[size];
    if (col == null || col < 0) throw new CmdError(`There's no ${bulk ? "Bulk" : "EU " + size} column in the sheet.`);
    const v = Math.floor(Number(o.value));
    if (!Number.isFinite(v) || Math.abs(v) > 9999) throw new CmdError("One of the numbers isn't valid.");
    const before = bulk ? row.bulk : row.sizes[size];
    const after = o.mode === "set" ? v : before + v;
    const name = `${row.model} / ${row.colourway} ${bulk ? "Bulk" : "EU" + size}`;
    if (after < 0) throw new CmdError(`Only ${before} left in ${name}, so you can't take ${-v}. Nothing was changed.`);
    if (after > 9999) throw new CmdError("That would be more than 9999 pairs.");
    if (bulk) row.bulk = after; else row.sizes[size] = after;
    if (after !== before) { cells.push({ rowNumber: row.rowNumber, col, value: after }); lines.push(`${name}: ${before} → ${after}`); }
    changes.push({ label: name, before, after, rowNumber: row.rowNumber, model: row.model, colourway: row.colourway, size: o.size });
  }
  let rate = null;
  if (b.rate) {
    const row = find(b.rate); touched.set(row.rowNumber, row);
    const v = Math.round(Number(b.rate.value) * 100) / 100;
    if (!(v > 0 && v < 100000)) throw new CmdError("That rate isn't valid.");
    if (inv.cols.retail < 0) throw new CmdError("There's no Retail (AUD) column in the sheet.");
    rate = { label: `${row.model} / ${row.colourway}`, before: row.retail, after: v, rowNumber: row.rowNumber, model: row.model, colourway: row.colourway };
    if (v !== row.retail) { cells.push({ rowNumber: row.rowNumber, col: inv.cols.retail, value: v }); lines.push(`${rate.label} rate: A$${row.retail} → A$${v}`); }
    row.retail = v;
  }
  if (!ops.length && !b.rate) throw new CmdError("Nothing to change.");
  await setInventoryCells(cells);
  if (lines.length) await audit(admin, "Stock command", `${text} → ${lines.join("; ")}`);
  return { ok: true, changes, rate, rows: [...touched.values()].map(summary) };
}

// Promo codes live in Stripe, so its own message ("code already exists", missing key permission) is the useful one
async function promoStep(fn) {
  try { return { value: await fn() }; }
  catch (e) { console.error("promo codes", e); return { error: "Stripe: " + String(e.message || e).replace(/^Stripe [^:]+: /, "") }; }
}

export async function GET(request) {
  const a = new URL(request.url).searchParams.get("a");
  if (a === "config") return json({ google: process.env.GOOGLE_CLIENT_ID || null, ready: authConfigured() && sheetsConfigured() && adminEmails().length > 0 });
  const admin = adminFrom(request);
  if (a === "me") return json({ admin: admin ? { email: admin.email, name: admin.name } : null });
  if (!admin) return json({ error: "Please sign in." }, 401);
  try {
    if (a === "dashboard") {
      const days = [7, 30, 90, 365].includes(+new URL(request.url).searchParams.get("days")) ? +new URL(request.url).searchParams.get("days") : 30;
      return json(await dashboard(days));
    }
    if (a === "orders") return json({ orders: cleanOrders(await readOrders()).reverse(), statuses: STATUSES, carriers: CARRIERS });
    if (a === "inventory") {
      const [inv, products] = await Promise.all([readInventory(), allProducts({ fresh: true })]);
      return json({ rows: linkRows(inv.rows, products).map(({ product, label, ...r }) => ({ ...r, product: product && { slug: product.slug, name: product.name, category: product.category, image: product.image, hidden: product.hidden, colour: product.colour, hex: product.hex } })), tab: SHOP.stockSheet.tab,
        categories: [...new Set(inv.rows.map((r) => r.category).filter(Boolean))] });
    }
    if (a === "products") return json({ products: (await allProducts({ fresh: true })).map(({ _row, ...p }) => p) });
    if (a === "promotions") {
      const all = await allProducts({ fresh: true });
      const { saved, ...promo } = await promotionsFor(all, { fresh: true });
      return json({ promo, saved, products: all.map((p) => ({ slug: p.slug, name: p.name, category: p.category, price: p.price, sale: p.sale ?? null, hidden: Boolean(p.hidden), image: p.cutout || p.images?.[0] || "" })) });
    }
    if (a === "promo-codes") {
      const r = await promoStep(listPromoCodes);
      return r.error ? json({ error: r.error }, 502) : json({ codes: r.value, live: /_live_/.test(process.env.STRIPE_SECRET_KEY || "") });
    }
    if (a === "customers") return json({ customers: (await listCustomers()).map(({ hash, google, row, ...c }) => ({ ...c, signIn: [hash && "password", google && "Google"].filter(Boolean).join(" + ") })) });
    if (a === "log") return json({ log: (await readTab(LOG_TAB, LOG_H)).slice(-200).reverse().map((r) => ({ time: r["Time (Sydney)"], admin: r.Admin, action: r.Action, details: r.Details })) });
  } catch (e) {
    console.error("admin GET", a, e);
    return json({ error: "Couldn't reach the stock sheet just now. Try again in a minute." }, 503);
  }
  return json({ error: "Not found" }, 404);
}

export async function POST(request) {
  const a = new URL(request.url).searchParams.get("a");
  if (!sameOrigin(request)) return json({ error: "Forbidden" }, 403);
  if (a === "logout") return json({ ok: true }, 200, { "Set-Cookie": clearCookie(ADMIN_COOKIE) });
  let b = {}; try { b = await request.json(); } catch {}
  if (a === "login") {
    if (!authConfigured() || !adminEmails().length) return json({ error: "Admin sign-in isn't set up yet (SESSION_SECRET, GOOGLE_CLIENT_ID and ADMIN_EMAILS on Vercel)." }, 503);
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "?";
    if (tooManyTries("adm:" + ip, 10)) return json({ error: "Too many attempts. Please wait 15 minutes." }, 429);
    noteTry("adm:" + ip);
    let g = null; try { g = await verifyGoogleIdToken(b.credential); } catch (e) { console.error(e); }
    if (!g || !isAdminEmail(g.email)) return json({ error: "This Google account doesn't have admin access." }, 403);
    const s = makeSession({ email: g.email, name: g.name }, "admin");
    await audit({ email: g.email }, "Signed in", ip);
    return json({ admin: { email: g.email, name: g.name } }, 200, { "Set-Cookie": cookie(ADMIN_COOKIE, s.value, s.age) });
  }
  const admin = adminFrom(request);
  if (!admin) return json({ error: "Please sign in again." }, 401);
  try {
    if (a === "inventory") {
      const changes = Array.isArray(b.changes) ? b.changes.slice(0, 500) : [];
      const inv = await readInventory(); const cells = []; const lines = [];
      for (const c of changes) {
        const row = inv.rows.find((r) => r.rowNumber === Number(c.rowNumber));
        const value = Math.floor(Number(c.value));
        if (!row || !(value >= 0 && value <= 9999)) return json({ error: "One of the stock numbers isn't valid." }, 400);
        const col = c.size === "bulk" ? inv.cols.bulk : inv.cols[Number(c.size)];
        if (col == null || col < 0) return json({ error: `No ${c.size} column in the sheet.` }, 400);
        const before = c.size === "bulk" ? row.bulk : row.sizes[Number(c.size)];
        if (before !== value) { cells.push({ rowNumber: row.rowNumber, col, value }); lines.push(`${row.model} / ${row.colourway} ${c.size === "bulk" ? "Bulk" : "EU" + c.size}: ${before} → ${value}`); }
      }
      await setInventoryCells(cells);
      if (lines.length) await audit(admin, "Stock updated", lines.join("; "));
      return json({ ok: true, changed: lines.length });
    }
    if (a === "stock-cmd") return json(await stockCommand(admin, b));
    if (a === "order-status") {
      const status = String(b.status || ""), carrier = String(b.carrier || ""), tracking = String(b.tracking || "").trim().slice(0, 60);
      if (!STATUSES.includes(status)) return json({ error: "Choose a status." }, 400);
      if (carrier && !CARRIERS.includes(carrier)) return json({ error: "Choose a carrier from the list." }, 400);
      if (tracking && !/^[\w -]+$/.test(tracking)) return json({ error: "Tracking numbers can only have letters, numbers, spaces and dashes." }, 400);
      const o = (await readOrders()).find((r) => r["Stripe session"] === b.session);
      if (!o) return json({ error: "Order not found. Refresh the page and try again." }, 404);
      const no = String(o["Order no."] || orderNo(o["Stripe session"]));
      const changed = status !== String(o.Status || "Processing") || carrier !== String(o.Carrier || "") || tracking !== String(o["Tracking no."] || "");
      if (!changed) return json({ ok: true, emailed: false });
      const when = sydney();
      await setOrderTracking(o._row, [no, status, carrier, tracking, when]);
      const emailed = b.notify !== false && await sendEmail({ to: o.Email, ...statusEmail(publicOrder({ ...o, Status: status, Carrier: carrier, "Tracking no.": tracking, "Status updated": when })) });
      await audit(admin, "Order updated", `${no}: ${status}${tracking ? `, ${carrier} ${tracking}` : ""}${emailed ? " (customer emailed)" : ""}`);
      return json({ ok: true, emailed });
    }
    if (a === "customer-reset") {
      // a customer forgot their password: set a one-off temporary one for the admin to pass on
      const c = await findCustomer(b.email);
      if (!c) return json({ error: "No account with that email." }, 404);
      const temp = crypto.randomBytes(9).toString("base64url");
      c.hash = hashPassword(temp); await saveCustomer(c);
      await audit(admin, "Reset a customer password", c.email);
      return json({ ok: true, temp });
    }
    if (a === "promo-create") {
      const { promo, error } = cleanPromoInput(b);
      if (error) return json({ error }, 400);
      const r = await promoStep(() => createPromoCode(promo));
      if (r.error) return json({ error: r.error }, 400);
      await audit(admin, "Promo code created", `${promo.code}: ${promoText(promo)}${promo.minSpend ? `, min spend A$${promo.minSpend}` : ""}${promo.maxUses ? `, ${promo.maxUses} uses` : ""}${b.expires ? `, ends ${b.expires}` : ""}`);
      return json({ ok: true, code: promo.code });
    }
    if (a === "promo-active") {
      const r = await promoStep(() => setPromoActive(b.id, b.active));
      if (r.error) return json({ error: r.error }, 400);
      await audit(admin, b.active ? "Promo code switched on" : "Promo code switched off", r.value.code);
      return json({ ok: true });
    }
    if (a === "promotions") {
      const all = await allProducts({ fresh: true });
      const before = await promotionsFor(all, { fresh: true });
      // Normal prices can be changed here too: check them all first, then check the sale against the new prices
      const priceChanges = [];
      for (const [slug, raw] of Object.entries(b.prices || {})) {
        const p = all.find((x) => x.slug === slug); if (!p) continue;
        const n = Math.round(Number(raw) * 100) / 100;
        if (!(n > 0 && n <= 5000)) return json({ error: `Enter a normal price for ${p.name}.` }, 400);
        if (n !== p.price) priceChanges.push({ p, n });
      }
      const after = all.map((p) => { const c = priceChanges.find((x) => x.p.slug === p.slug); return c ? { ...p, price: c.n } : p; });
      const { promo, error } = cleanPromotions(b, after);
      if (error) return json({ error }, 400);
      for (const { p, n } of priceChanges) {
        const { product, error: perr } = cleanProduct({ price: n }, p);
        if (perr) return json({ error: `${p.name}: ${perr}` }, 400);
        if (product.sale && product.sale >= n) product.sale = null;   // an old product-level sale price that's no longer a discount
      }
      for (const { p, n } of priceChanges) {
        const { product } = cleanProduct({ price: n }, p);
        if (product.sale && product.sale >= n) product.sale = null;
        await saveProduct(product, { hidden: Boolean(p.hidden), by: admin.email });
      }
      await savePromotions(promo, { by: admin.email });
      const name = (slug) => all.find((p) => p.slug === slug)?.name || slug;
      const changes = [];
      if (priceChanges.length) changes.push(`normal price changed: ${priceChanges.map(({ p, n }) => `${p.name} A$${p.price} → A$${n}`).join(", ")}`);
      if (before.sale.active !== promo.sale.active) changes.push(promo.sale.active ? `sale switched on ("${promo.sale.name}")` : "sale switched off");
      else if (before.sale.name !== promo.sale.name) changes.push(`sale renamed "${promo.sale.name}"`);
      const added = Object.keys(promo.sale.items).filter((k) => !(k in before.sale.items));
      const removed = Object.keys(before.sale.items).filter((k) => !(k in promo.sale.items));
      const repriced = Object.keys(promo.sale.items).filter((k) => k in before.sale.items && before.sale.items[k] !== promo.sale.items[k]);
      if (added.length) changes.push(`added to sale: ${added.map((k) => `${name(k)} A$${promo.sale.items[k]}`).join(", ")}`);
      if (removed.length) changes.push(`removed from sale: ${removed.map(name).join(", ")}`);
      if (repriced.length) changes.push(`sale price changed: ${repriced.map((k) => `${name(k)} A$${before.sale.items[k]} → A$${promo.sale.items[k]}`).join(", ")}`);
      const bh = before.hero || {}, h = promo.hero;
      if (bh.slug !== h.slug || bh.number !== h.number || bh.label !== h.label) changes.push(`landing page: ${name(h.slug)} · "${[h.number, h.label].filter(Boolean).join(" ")}"`);
      await audit(admin, "Promotions updated", changes.join("; ") || "no changes");
      return json({ ok: true, promo });
    }
    if (a === "product") {
      const all = await allProducts({ fresh: true });
      const existing = b.product?.slug ? all.find((p) => p.slug === b.product.slug) : null;
      if (!existing && b.product?.slug && b.isNew === false) return json({ error: "That product no longer exists." }, 404);
      const { product, error } = cleanProduct(b.product || {}, existing);
      if (error) return json({ error }, 400);
      if (!existing && all.some((p) => p.slug === product.slug)) return json({ error: "Another product already uses that name/web address." }, 409);
      // every linked stock row must exist in Master Inventory, or the product could never be sold
      const inv = await readInventory();
      // (only links that are new or changed: an untouched colour keeps working as before)
      const same = (x, y) => x && y && String(x.model).toLowerCase() === String(y.model).toLowerCase() && String(x.colourway).toLowerCase() === String(y.colourway).toLowerCase();
      const refs = (product.colourways.length ? product.colourways.map((c) => c.sheet).filter(Boolean) : [product.sheetRow].filter(Boolean))
        .filter((r) => !(existing && (existing.colourways || []).some((c) => same(c.sheet, r)) || same(existing?.sheetRow, r)));
      const missing = refs.filter((r) => !inv.rows.some((x) => x.model.toLowerCase() === String(r.model).toLowerCase() && x.colourway.toLowerCase() === String(r.colourway).toLowerCase()));
      if (missing.length) return json({ error: `Not in Master Inventory: ${missing.map((r) => `${r.model} / ${r.colourway}`).join(", ")}. Add the row in the sheet first, or fix the spelling.` }, 400);
      const hidden = Boolean(b.hidden);
      await saveProduct(product, { hidden, by: admin.email });
      const what = existing ? Object.keys(product).filter((k) => JSON.stringify(product[k]) !== JSON.stringify(existing[k])).join(", ") || "no changes" : "new product";
      await audit(admin, existing ? `Edited ${product.name}` : `Added ${product.name}`, `${what}${hidden !== Boolean(existing?.hidden) ? (hidden ? " · hidden from shop" : " · shown in shop") : ""}`);
      return json({ ok: true, product: { ...product, hidden } });
    }
  } catch (e) {
    if (e instanceof CmdError) return json({ error: e.message }, 400);
    console.error("admin POST", a, e);
    return json({ error: "Couldn't save to the stock sheet. Nothing was changed; try again in a minute." }, 503);
  }
  return json({ error: "Not found" }, 404);
}
