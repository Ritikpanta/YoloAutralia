// Read and update stock in the Yolo_StockRecord Google Sheet through a service account.
// No SDK: signs the OAuth JWT with node:crypto and calls the Sheets REST API with fetch.
import crypto from "node:crypto";
import { SHOP, ALL_SIZES as SIZES } from "./shop-config.js";

const CORE_SIZES = [39, 40, 41, 42, 43];   // these columns must exist; 35 to 38 count as 0 when the sheet has no column for them
let cachedToken = null;

export function sheetsConfigured() {
  return Boolean(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
}

function serviceAccount() {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error("GOOGLE_SERVICE_ACCOUNT_JSON is not set");
  const sa = JSON.parse(raw);
  if (sa.private_key) sa.private_key = sa.private_key.replace(/\\n/g, "\n");
  return sa;
}

const b64url = (buf) => Buffer.from(buf).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");

async function accessToken() {
  if (cachedToken && cachedToken.exp > Date.now() + 60_000) return cachedToken.token;
  const sa = serviceAccount();
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email, scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600
  }));
  const sig = crypto.createSign("RSA-SHA256").update(`${header}.${claim}`).sign(sa.private_key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${header}.${claim}.${b64url(sig)}`
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google auth failed: ${data.error_description || data.error || res.status}`);
  cachedToken = { token: data.access_token, exp: Date.now() + data.expires_in * 1000 };
  return cachedToken.token;
}

async function gapi(path, options = {}) {
  const sheetId = process.env.STOCK_SHEET_ID || SHOP.stockSheet.id;
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${sheetId}${path}`, {
    ...options,
    headers: { Authorization: `Bearer ${await accessToken()}`, "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Sheets ${path}: ${data?.error?.message || res.status}`);
  return data;
}

const norm = (s) => String(s || "").trim().toLowerCase();
const colLetter = (i) => { let s = ""; i += 1; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

// Google allows ~60 sheet reads a minute, so shop pages share one recent read instead of one each.
// maxAge: use a read up to this old (ms). staleOk: if Google refuses, use the last read (up to 2 min) instead of failing.
// Writes (decrementStock, admin) call it with neither, so they always work from a fresh read.
let inv = { at: 0, data: null, pending: null };
export async function readInventory({ maxAge = 0, staleOk = false } = {}) {
  if (maxAge && inv.data && Date.now() - inv.at < maxAge) return inv.data;
  inv.pending ||= fetchInventory().then((d) => { inv = { at: Date.now(), data: d, pending: null }; return d; }, (e) => { inv.pending = null; throw e; });
  try { return await inv.pending; }
  catch (e) { if (staleOk && inv.data && Date.now() - inv.at < 120_000) return inv.data; throw e; }
}

// Returns { rows: [{rowNumber, model, colourway, sizes:{39:n..}, bulk}], cols }
async function fetchInventory() {
  const tab = SHOP.stockSheet.tab;
  const data = await gapi(`/values/${encodeURIComponent(`'${tab}'!A1:Z400`)}?valueRenderOption=UNFORMATTED_VALUE`);
  const values = data.values || [];
  const head = (values[0] || []).map((h) => norm(h));
  const idx = (name) => head.indexOf(norm(name));
  const cols = { model: idx("Model"), colourway: idx("Colourway"), bulk: idx("Bulk"), base: idx("Base Colour"), category: idx("Category"),
    retail: idx("Retail (AUD)"), total: idx("Total Pairs"), value: idx("Stock Value (AUD)"), notes: idx("Notes") };
  SIZES.forEach((s) => { cols[s] = idx(String(s)); });
  if (cols.model < 0 || cols.colourway < 0 || CORE_SIZES.some((s) => cols[s] < 0)) throw new Error(`Stock sheet headers not found in '${tab}'`);
  const num = (v) => (typeof v === "number" ? v : Number(v) || 0);
  const rows = [];
  values.slice(1).forEach((r, i) => {
    const model = r[cols.model];
    if (!model || norm(model) === "total") return;
    const sizes = {};
    SIZES.forEach((s) => { sizes[s] = cols[s] >= 0 ? num(r[cols[s]]) : 0; });
    rows.push({ rowNumber: i + 2, model: String(model).trim(), colourway: String(r[cols.colourway] || "").trim(), sizes, bulk: cols.bulk >= 0 ? num(r[cols.bulk]) : 0,
      retail: cols.retail >= 0 ? num(String(r[cols.retail] ?? "").toString().replace(/[$,\s]/g, "")) : 0, category: cols.category >= 0 ? String(r[cols.category] || "").trim() : "" });
  });
  return { rows, cols, width: head.length };
}

export function findRow(inv, ref) {
  return inv.rows.find((r) => norm(r.model) === norm(ref.model) && norm(r.colourway) === norm(ref.colourway));
}

// How many pairs can be sold for this row/size. Rows with no per-size counts use the Bulk column.
export function available(row, size) {
  if (!row) return 0;
  const sized = Object.values(row.sizes).some((n) => n > 0);
  return sized ? row.sizes[size] || 0 : row.bulk;
}

// Decrement stock for paid items. items: [{ref:{model,colourway}, size, qty}]
// Returns notes for anything that couldn't be fully deducted (oversold).
export async function decrementStock(items) {
  const inv = await readInventory();
  const tab = SHOP.stockSheet.tab;
  const pending = new Map(); // "row:col" -> {range, value}
  const notes = [];
  for (const it of items) {
    const row = findRow(inv, it.ref);
    if (!row) { notes.push(`No stock row for ${it.ref.model} / ${it.ref.colourway}`); continue; }
    const sized = Object.values(row.sizes).some((n) => n > 0);
    const col = sized ? inv.cols[it.size] : inv.cols.bulk;
    if (col < 0) { notes.push(`No Bulk column for ${row.model}`); continue; }
    const current = sized ? row.sizes[it.size] : row.bulk;
    const next = Math.max(0, current - it.qty);
    if (current < it.qty) notes.push(`OVERSOLD ${row.model} ${row.colourway} EU${it.size}: had ${current}, sold ${it.qty}`);
    if (sized) row.sizes[it.size] = next; else row.bulk = next;
    pending.set(`${row.rowNumber}:${col}`, { range: `'${tab}'!${colLetter(col)}${row.rowNumber}`, values: [[next]] });
  }
  if (pending.size) {
    await gapi(`/values:batchUpdate`, { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data: [...pending.values()] }) });
  }
  return notes;
}

// ---- Order log tab (also used to make webhook processing idempotent) ----
export const ORDER_HEADERS = ["Date (Sydney)", "Stripe session", "Name", "Email", "Phone", "Ship to", "Items", "Total (AUD)", "Stock updated", "Notes",
  "Order no.", "Status", "Carrier", "Tracking no.", "Status updated", "Balance due (AUD)"];
let orderHeadersDone = false;

async function ensureOrdersTab() {
  const tab = SHOP.stockSheet.ordersTab;
  const meta = await gapi(`?fields=sheets.properties.title`);
  if (!(meta.sheets || []).some((s) => s.properties.title === tab)) {
    await gapi(`:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }) });
  } else if (orderHeadersDone) return;
  // (Re)write the header row once per server start, so tabs made before the tracking columns get them too
  await gapi(`/values/${encodeURIComponent(`'${tab}'!A1`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [ORDER_HEADERS] }) });
  orderHeadersDone = true;
}

// Status, Carrier, Tracking no., Status updated of one order row
export async function setOrderTracking(rowNumber, values) {
  await ensureOrdersTab();
  const tab = SHOP.stockSheet.ordersTab;
  const first = colLetter(ORDER_HEADERS.indexOf("Order no.")), last = colLetter(ORDER_HEADERS.indexOf("Status updated"));
  await gapi(`/values/${encodeURIComponent(`'${tab}'!${first}${rowNumber}:${last}${rowNumber}`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [values] }) });
}

export async function orderAlreadyLogged(sessionId) {
  await ensureOrdersTab();
  const tab = SHOP.stockSheet.ordersTab;
  const data = await gapi(`/values/${encodeURIComponent(`'${tab}'!B:B`)}`);
  return (data.values || []).some((r) => r[0] === sessionId);
}

export async function logOrder(row) {
  await ensureOrdersTab();
  const tab = SHOP.stockSheet.ordersTab;
  await gapi(`/values/${encodeURIComponent(`'${tab}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: "POST", body: JSON.stringify({ values: [row] })
  });
}

// ---- Generic tab helpers (customers, website products, admin log) ----
const tabCache = { at: 0, titles: null };
async function tabTitles() {
  if (tabCache.titles && Date.now() - tabCache.at < 60_000) return tabCache.titles;
  const meta = await gapi(`?fields=sheets.properties.title`);
  tabCache.titles = (meta.sheets || []).map((s) => s.properties.title); tabCache.at = Date.now();
  return tabCache.titles;
}

// Creates the tab with a header row if it doesn't exist yet.
export async function ensureTab(tab, headers) {
  if ((await tabTitles()).includes(tab)) return;
  await gapi(`:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tab } } }] }) });
  await gapi(`/values/${encodeURIComponent(`'${tab}'!A1`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [headers] }) });
  tabCache.titles = null;
}

// All rows of a tab as objects keyed by header, each with its 1-based sheet row number.
export async function readTab(tab, headers) {
  if (headers) await ensureTab(tab, headers);
  else if (!(await tabTitles()).includes(tab)) return [];
  const data = await gapi(`/values/${encodeURIComponent(`'${tab}'!A1:Z5000`)}?valueRenderOption=UNFORMATTED_VALUE`);
  const values = data.values || [];
  const head = (values[0] || []).map((h) => String(h).trim());
  return values.slice(1).map((r, i) => {
    const o = { _row: i + 2 };
    head.forEach((h, j) => { o[h] = r[j] ?? ""; });
    return o;
  });
}

export async function appendRows(tab, rows) {
  await gapi(`/values/${encodeURIComponent(`'${tab}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
    method: "POST", body: JSON.stringify({ values: rows })
  });
}

export async function writeRow(tab, rowNumber, values) {
  await gapi(`/values/${encodeURIComponent(`'${tab}'!A${rowNumber}`)}?valueInputOption=RAW`, { method: "PUT", body: JSON.stringify({ values: [values] }) });
}

// Set individual stock cells: [{ rowNumber, col (0-based), value }]
export async function setInventoryCells(cells) {
  const tab = SHOP.stockSheet.tab;
  if (!cells.length) return;
  await gapi(`/values:batchUpdate`, {
    method: "POST",
    body: JSON.stringify({ valueInputOption: "RAW", data: cells.map((c) => ({ range: `'${tab}'!${colLetter(c.col)}${c.rowNumber}`, values: [[c.value]] })) })
  });
}

// Add a Master Inventory row below `afterRow` (a 1-based sheet row). The row above is copied first so formats and
// formulas (Total Pairs, Stock Value) come along, then the typed cells are filled in. `afterRow` must be above the
// last data row so the TOTAL row's SUM ranges grow to include the new row.
export async function insertInventoryRow(afterRow, fields) {
  const tab = SHOP.stockSheet.tab;
  const meta = await gapi(`?fields=sheets.properties(sheetId,title)`);
  const sheetId = (meta.sheets || []).find((s) => s.properties.title === tab)?.properties.sheetId;
  if (sheetId == null) throw new Error(`No '${tab}' tab`);
  const inv = await readInventory();
  const tpl = await gapi(`/values/${encodeURIComponent(`'${tab}'!A${afterRow}:Z${afterRow}`)}?valueRenderOption=FORMULA`);
  const formula = (tpl.values?.[0] || []).map((v) => typeof v === "string" && v.startsWith("="));
  await gapi(`:batchUpdate`, { method: "POST", body: JSON.stringify({ requests: [
    { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: afterRow, endIndex: afterRow + 1 }, inheritFromBefore: true } },
    { copyPaste: { source: { sheetId, startRowIndex: afterRow - 1, endRowIndex: afterRow, startColumnIndex: 0, endColumnIndex: Math.max(inv.width, 1) },
      destination: { sheetId, startRowIndex: afterRow, endRowIndex: afterRow + 1, startColumnIndex: 0, endColumnIndex: Math.max(inv.width, 1) }, pasteType: "PASTE_NORMAL" } }
  ] }) });
  const c = inv.cols, row = afterRow + 1, cells = [];
  const put = (col, value) => { if (col >= 0 && !formula[col]) cells.push({ range: `'${tab}'!${colLetter(col)}${row}`, values: [[value]] }); };
  const total = SIZES.reduce((n, s) => n + (fields.sizes[s] || 0), 0) || fields.bulk || 0;
  // every non-formula cell is overwritten (empty if not given), so nothing copied from the row above stays behind
  for (let col = 0; col < inv.width; col++) {
    const v = col === c.model ? fields.model : col === c.colourway ? fields.colourway : col === c.base ? fields.base : col === c.category ? fields.category
      : col === c.bulk ? (fields.bulk || "") : col === c.retail ? (fields.retail ?? "") : col === c.total ? total : col === c.value ? (fields.retail ? total * fields.retail : "")
      : SIZES.find((s) => c[s] === col) != null ? (fields.sizes[SIZES.find((s) => c[s] === col)] || "") : "";
    put(col, v);
  }
  await gapi(`/values:batchUpdate`, { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data: cells }) });
  return row;
}

// Web Orders rows as objects (newest last)
export async function readOrders() {
  const tab = SHOP.stockSheet.ordersTab;
  if (!(await tabTitles()).includes(tab)) return [];
  await ensureOrdersTab();
  return readTab(tab);
}
// One order by its number (the "(stock)" note rows are skipped)
export async function findOrder(no) {
  return (await readOrders()).find((o) => String(o["Order no."]).toUpperCase() === no);
}
// The customer paid the balance on an order: add it to the total, clear what's owed and note the payment.
// The payment id in the note stops a Stripe retry from counting it twice.
export async function recordBalancePaid(no, amount, paymentId) {
  const o = await findOrder(no);
  if (!o) throw new Error(`No order ${no} for balance payment ${paymentId}`);
  if (String(o.Notes).includes(paymentId)) return;
  const cell = (h, value) => ({ range: `'${SHOP.stockSheet.ordersTab}'!${colLetter(ORDER_HEADERS.indexOf(h))}${o._row}`, values: [[value]] });
  await gapi(`/values:batchUpdate`, { method: "POST", body: JSON.stringify({ valueInputOption: "RAW", data: [
    cell("Total (AUD)", (Number(o["Total (AUD)"]) || 0) + amount), cell("Balance due (AUD)", Math.max(0, (Number(o["Balance due (AUD)"]) || 0) - amount)),
    cell("Notes", [o.Notes, `Balance of A$${amount.toFixed(2)} paid (${paymentId})`].filter(Boolean).join(" | "))] }) });
}
export function forgetTabs() { tabCache.titles = null; }   // after tabs are added/removed outside this server
