// Offline tests for the checkout, stock and webhook functions (Stripe + Google mocked).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";

const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
process.env.GOOGLE_SERVICE_ACCOUNT_JSON = JSON.stringify({ client_email: "bot@test.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
process.env.STRIPE_SECRET_KEY = "sk_test_x";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
process.env.SITE_URL = "https://yolo.example";

// --- fake Google Sheet + Stripe ---
let sheet, orders, stripeCalls, tabs;
function resetSheet() {
  sheet = [
    ["Model", "Colourway", "Base Colour", "Category", "39", "40", "41", "42", "43", "Bulk", "Total Pairs"],
    ["Odin", "Patent Tan", "Tan", "Loafers & Dress", 1, 1, 1, 1, "", "", 4],
    ["Odin", "Black", "Black", "Loafers & Dress", "", "", 1, "", 1, "", 2],
    ["Vista", "Tan", "Tan", "Sneakers", "", "", "", "", "", 2, 2],
    ["TOTAL", "", "", "", 99, 99, 99, 99, 99, 99, 99]
  ];
  orders = []; stripeCalls = []; tabs = ["Master Inventory"];
}
const colIdx = (L) => L.charCodeAt(0) - 65;
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  const ok = (b) => new Response(JSON.stringify(b), { status: 200 });
  if (u.startsWith("https://oauth2.googleapis.com/token")) return ok({ access_token: "tok", expires_in: 3600 });
  if (u.startsWith("https://api.stripe.com/v1/checkout/sessions")) { stripeCalls.push(decodeURIComponent(opts.body)); return ok({ id: "cs_1", url: "https://checkout.stripe.com/c/cs_1" }); }
  if (u.includes("sheets.googleapis.com")) {
    const path = decodeURIComponent(u.split("/spreadsheets/")[1].replace(/^[^/?:]+/, ""));
    if (path.startsWith("?fields")) return ok({ sheets: tabs.map((t) => ({ properties: { title: t } })) });
    if (path.startsWith(":batchUpdate")) { tabs.push(JSON.parse(opts.body).requests[0].addSheet.properties.title); return ok({}); }
    if (path.includes("'Master Inventory'!A1:Z400")) return ok({ values: sheet });
    if (path.startsWith("/values:batchUpdate")) {
      for (const d of JSON.parse(opts.body).data) { const m = d.range.match(/!([A-Z])(\d+)$/); sheet[Number(m[2]) - 1][colIdx(m[1])] = d.values[0][0]; }
      return ok({});
    }
    if (path.includes("'Web Orders'!B:B")) return ok({ values: orders.map((r) => [r[1]]) });
    if (path.includes("'Web Orders'!A1:append")) { orders.push(...JSON.parse(opts.body).values); return ok({}); }
    if (path.includes("'Web Orders'!A1?")) return ok({});
  }
  throw new Error("unexpected fetch " + u);
};

const { POST: checkout } = await import("../api/checkout.js");
const { GET: stock } = await import("../api/stock.js");
const { POST: webhook } = await import("../api/stripe-webhook.js");
const { formEncode } = await import("../lib/stripe.js");
const { SHOP } = await import("../lib/shop-config.js");
const SALE_ON = SHOP.saleEvent.active;
const req = (items) => new Request("https://yolo.example/api/checkout", { method: "POST", body: JSON.stringify({ items }) });

beforeEach(() => { resetSheet(); SHOP.saleEvent.active = false; });   // full-price tests; the sale has its own test

test("checkout prices from the catalogue, adds flat shipping under the threshold", async () => {
  const res = await checkout(req([{ slug: "odin", colour: "patent-tan", size: 41, qty: 1, unit: 1 }]));
  assert.equal(res.status, 200);
  assert.equal((await res.json()).url, "https://checkout.stripe.com/c/cs_1");
  const body = stripeCalls[0];
  assert.match(body, /line_items\[0\]\[price_data\]\[unit_amount\]=9000/);   // A$90, browser "unit" ignored
  assert.match(body, /fixed_amount\]\[amount\]=1200/);                       // A$12 shipping
  assert.match(body, /metadata\[l0\]=odin\|patent-tan\|41\|1\|/);
  assert.match(body, /allowed_countries\]\[0\]=AU/);
});

test("free shipping at or over A$150", async () => {
  const res = await checkout(req([{ slug: "odin", colour: "patent-tan", size: 40, qty: 1 }, { slug: "odin", colour: "patent-tan", size: 41, qty: 1 }]));
  assert.equal(res.status, 200);
  assert.match(stripeCalls[0], /fixed_amount\]\[amount\]=0&/);
});

test("store-wide sale fallback: checkout charges the per-shoe sale price", async () => {
  SHOP.saleEvent.active = true;
  const res = await checkout(req([{ slug: "odin", colour: "patent-tan", size: 41, qty: 1 }, { slug: "vista", colour: "tan", size: 41, qty: 1 }]));
  assert.equal(res.status, 200);
  assert.match(stripeCalls[0], /line_items\[0\]\[price_data\]\[unit_amount\]=6500/);   // Odin A$90 -> A$65
  assert.match(stripeCalls[0], /line_items\[1\]\[price_data\]\[unit_amount\]=6500/);   // Vista A$80 -> A$65
  SHOP.saleEvent.active = SALE_ON;
});

test("rejects sizes that are out of stock in the sheet", async () => {
  const res = await checkout(req([{ slug: "odin", colour: "black", size: 40, qty: 1 }]));
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /sold out/);
});

test("rejects more than available, summed across duplicate lines", async () => {
  const res = await checkout(req([{ slug: "odin", colour: "patent-tan", size: 39, qty: 1 }, { slug: "odin", colour: "patent-tan", size: 39, qty: 1 }]));
  assert.equal(res.status, 409);
});

test("bulk rows (no size counts) use the Bulk column", async () => {
  assert.equal((await checkout(req([{ slug: "vista", colour: "tan", size: 42, qty: 2 }]))).status, 200);
  assert.equal((await checkout(req([{ slug: "vista", colour: "tan", size: 42, qty: 3 }]))).status, 409);
});

test("validation errors", async () => {
  assert.equal((await checkout(req([]))).status, 400);
  assert.equal((await checkout(req([{ slug: "odin", colour: "nope", size: 41, qty: 1 }]))).status, 400);
  assert.equal((await checkout(req([{ slug: "odin", colour: "black", size: 44, qty: 1 }]))).status, 400);
  assert.equal((await checkout(req([{ slug: "odin", colour: "black", size: 41, qty: 9 }]))).status, 400);
  assert.equal((await checkout(req([{ slug: "fake", size: 41, qty: 1 }]))).status, 400);
});

test("stock endpoint returns live sizes", async () => {
  const r = await (await stock(new Request("https://yolo.example/api/stock?slug=odin"))).json();
  assert.equal(r.live, true);
  assert.deepEqual(r.colours.black, { 39: 0, 40: 0, 41: 1, 42: 0, 43: 1 });
});

test("stock totals add every colourway and size, and use Bulk for rows without sizes", async () => {
  const r = await (await stock(new Request("https://yolo.example/api/stock?all=1"))).json();
  assert.equal(r.live, true);
  assert.equal(r.totals.odin, 6);
});

function signed(event, secret = "whsec_test") {
  const body = JSON.stringify(event); const t = Math.floor(Date.now() / 1000);
  const v1 = crypto.createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");
  return new Request("https://yolo.example/api/stripe-webhook", { method: "POST", body, headers: { "stripe-signature": `t=${t},v1=${v1}` } });
}
const paidEvent = (id = "cs_paid") => ({ type: "checkout.session.completed", data: { object: {
  id, created: 1764000000, payment_status: "paid", amount_total: 9000 + 1200,
  metadata: { source: "yolo-au-web", lines: "2", l0: "odin|patent-tan|41|1|", l1: "vista|tan|42|1|" },
  customer_details: { name: "Sam Test", email: "sam@example.com", phone: "+61400000000" },
  shipping_details: { name: "Sam Test", address: { line1: "1 George St", city: "Sydney", state: "NSW", postal_code: "2000", country: "AU" } }
} } });

test("webhook rejects bad signatures", async () => {
  assert.equal((await webhook(signed(paidEvent(), "whsec_wrong"))).status, 400);
});

test("webhook logs the order, decrements stock once, and is idempotent", async () => {
  assert.equal((await webhook(signed(paidEvent()))).status, 200);
  assert.equal(sheet[1][6], 0);           // Odin Patent Tan EU41: 1 -> 0
  assert.equal(sheet[3][9], 1);           // Vista bulk: 2 -> 1
  assert.ok(tabs.includes("Web Orders"));
  assert.equal(orders.length, 1);
  assert.match(orders[0][6], /1× Odin Patent Tan EU41; 1× Vista Tan EU42/);
  // Stripe retries the same event
  assert.equal((await webhook(signed(paidEvent()))).status, 200);
  assert.equal(sheet[1][6], 0); assert.equal(sheet[3][9], 1); assert.equal(orders.length, 1);
});

test("a free order (100% promo code) is still logged and taken off stock; unpaid ones aren't", async () => {
  const e = paidEvent("cs_free"); Object.assign(e.data.object, { payment_status: "no_payment_required", amount_total: 0, total_details: { amount_discount: 18500 } });
  e.data.object.metadata.promo = "RITIK100";
  assert.equal((await webhook(signed(e))).status, 200);
  assert.equal(orders.length, 1); assert.equal(orders[0][7], 0); assert.match(orders[0][9], /RITIK100: A\$185\.00 off/);
  assert.equal(sheet[1][6], 0);
  const u = paidEvent("cs_unpaid"); u.data.object.payment_status = "unpaid";
  await webhook(signed(u)); assert.equal(orders.length, 1);
});

test("webhook notes oversells instead of going negative", async () => {
  sheet[1][6] = 0;
  await webhook(signed(paidEvent("cs_over")));
  assert.equal(sheet[1][6], 0);
  assert.ok(orders.some((r) => /OVERSOLD/.test(r[9])));
});

test("form encoding for Stripe", () => {
  assert.equal(decodeURIComponent(formEncode({ a: { b: [{ c: 1 }, 2] }, d: "x y" })), "a[b][0][c]=1&a[b][1]=2&d=x y");
});

test("shop stock reads share one sheet read, and survive Google refusing for a moment", async () => {
  let reads = 0, refuse = false;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (String(url).includes("A1%3AZ400") || decodeURIComponent(String(url)).includes("A1:Z400")) { reads++; if (refuse) return new Response(JSON.stringify({ error: { message: "Quota exceeded" } }), { status: 429 }); }
    return real(url, opts);
  };
  try {
    const { readInventory } = await import("../lib/sheets.js");
    await readInventory();                                   // fresh read fills the cache
    const before = reads;
    await Promise.all(Array.from({ length: 20 }, () => stock(new Request("https://yolo.example/api/stock?slug=odin"))));
    assert.equal(reads, before, "20 product views within 20 s reuse the cached read");
    refuse = true;
    const res = await checkout(req([{ slug: "odin", colour: "patent-tan", size: 41, qty: 1 }]));
    assert.equal(res.status, 200, "checkout still opens on the last good stock read");
    await assert.rejects(readInventory(), /Quota/, "a write path never gets stale stock");
  } finally { globalThis.fetch = real; }
});

test("photo clean-up only fetches from our photo hosts", async () => {
  const { allowedPhotoUrl } = await import("../lib/photo.js");
  assert.ok(allowedPhotoUrl("https://cdn2.blanxer.com/uploads/x.webp"));
  for (const u of ["http://cdn2.blanxer.com/x.webp", "https://evil.com/x.png", "https://cdn2.blanxer.com.evil.com/x", "https://user:pw@cdn2.blanxer.com/x", "file:///etc/passwd", ""]) assert.equal(allowedPhotoUrl(u), false, u);
});

test("paid order: gets an order number, texts the owners, and the customer can track it", async () => {
  process.env.SESSION_SECRET = "s".repeat(48);
  Object.assign(process.env, { TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+61400000001", ORDER_ALERT_PHONES: "+61480000000, +61449000000" });
  const texts = []; const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = decodeURIComponent(String(url));
    if (u.startsWith("https://api.twilio.com/")) { texts.push(Object.fromEntries(new URLSearchParams(opts.body))); return new Response("{}", { status: 201 }); }
    if (u.includes("'Web Orders'!A1:Z5000")) return new Response(JSON.stringify({ values: [(await import("../lib/sheets.js")).ORDER_HEADERS, ...orders] }), { status: 200 });
    return real(url, opts);
  };
  try {
    assert.equal((await webhook(signed(paidEvent("cs_live_abc123xyz789")))).status, 200);
    const row = orders.find((r) => r[1] === "cs_live_abc123xyz789");
    assert.equal(row[10], "YOLO-XYZ789"); assert.equal(row[11], "Processing");
    assert.equal(texts.length, 2);
    assert.deepEqual(texts.map((t) => t.To).sort(), ["+61449000000", "+61480000000"]);
    assert.match(texts[0].Body, /New YOLO order YOLO-XYZ789, A\$102\.00: 1× Odin Patent Tan EU41/);

    (await import("../lib/sheets.js")).forgetTabs();          // the tab list is cached; the webhook just added Web Orders
    const { GET: trackGet, POST: trackPost } = await import("../api/track.js");
    const post = (body) => trackPost(new Request("https://yolo.example/api/track", { method: "POST", body: JSON.stringify(body) }));
    assert.equal((await post({ order: "yolo-xyz789", email: "other@example.com" })).status, 404, "wrong email reveals nothing");
    const ok = await post({ order: "YOLO-XYZ789", email: " Sam@Example.com " });
    assert.equal(ok.status, 200);
    const d = await ok.json();
    assert.equal(d.order.status, "Processing"); assert.equal(d.order.firstName, "Sam");
    assert.ok(!JSON.stringify(d).includes("George St") && !JSON.stringify(d).includes("sam@example.com"), "no address or email in the tracking reply");
    assert.equal((await trackGet(new Request(`https://yolo.example/api/track?o=YOLO-XYZ789&k=${d.key}`))).status, 200, "emailed link works");
    assert.equal((await trackGet(new Request("https://yolo.example/api/track?o=YOLO-XYZ789&k=wrongkeywrongkey"))).status, 404);
  } finally {
    globalThis.fetch = real;
    for (const k of ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM", "ORDER_ALERT_PHONES"]) delete process.env[k];
  }
});

test("women's and unisex sizes: only the range each colour is made in, and only the colour in stock", async () => {
  sheet.splice(4, 0, ["Series", "Series 001 Brown and tan", "Brown", "Sneakers", "", "", "", "", "", 1, 1],
    ["Series", "Series 001 White and tan", "White", "Sneakers", "", "", "", "", "", 0, 0],
    ["Essential", "White", "White", "Sneakers", "", "", "", "", "", 9, 9], ["Essential", "Brown", "Brown", "Sneakers", "", "", "", "", "", 17, 17]);
  const buy = async (slug, colour, size, qty = 1) => (await checkout(req([{ slug, colour, size, qty }]))).status;
  assert.equal(await buy("series-001", "brown-and-tan", 36), 200);
  assert.equal(await buy("series-001", "brown-and-tan", 36, 2), 409);
  assert.equal(await buy("series-001", "brown-and-tan", 42), 400);
  assert.equal(await buy("series-001", "white-and-tan", 36), 409);
  assert.equal(await buy("essential-vegan", "white", 35), 200);
  assert.equal(await buy("essential-vegan", "brown", 35), 200);
  assert.equal(await buy("essential-vegan", "brown", 44), 400);
  assert.equal(await buy("odin", "patent-tan", 38), 400);
  const d = await (await stock(new Request("https://yolo.example/api/stock?slug=series-001"))).json();
  assert.deepEqual(d.colours["brown-and-tan"], { 35: 1, 36: 1, 37: 1, 38: 1, 39: 1 });
  assert.equal(d.left["brown-and-tan"], 1);          // one pair, not one per size
  assert.equal(d.left["white-and-tan"], 0);
});

test("balance on an order: the sheet sets the amount, paying clears it once and isn't logged as a new order", async () => {
  const { ORDER_HEADERS, forgetTabs } = await import("../lib/sheets.js");
  const { GET: pay } = await import("../api/pay.js");
  const row = Object.assign(Array(ORDER_HEADERS.length).fill(""), { 1: "cs_live_x", 7: 132, 9: "note", 10: "YOLO-6BSOIE", 11: "Processing", 15: 15 });
  tabs.push("Web Orders"); forgetTabs();
  const real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const u = decodeURIComponent(String(url));
    if (u.includes("'Web Orders'!A1:Z5000")) return new Response(JSON.stringify({ values: [ORDER_HEADERS, row] }));
    if (u.includes("/values:batchUpdate")) { for (const d of JSON.parse(opts.body).data) row[colIdx(d.range.match(/!([A-Z])2$/)[1])] = d.values[0][0]; return new Response("{}"); }
    return real(url, opts);
  };
  try {
    const open = () => pay(new Request("https://yolo.example/api/pay?o=yolo-6bsoie&amount=1"));
    const res = await open();
    assert.equal(res.status, 303); assert.equal(res.headers.get("location"), "https://checkout.stripe.com/c/cs_1");
    assert.match(stripeCalls[0], /\[unit_amount\]=1500&/); assert.doesNotMatch(stripeCalls[0], /shipping/);
    const paid = () => webhook(signed({ type: "checkout.session.completed", data: { object: { id: "cs_bal", payment_status: "paid", amount_total: 1500, metadata: { source: "yolo-au-web", balanceFor: "YOLO-6BSOIE" } } } }));
    assert.equal((await paid()).status, 200); await paid();
    assert.equal(row[7], 147); assert.equal(row[15], 0); assert.equal(orders.length, 0);
    assert.match((await open()).headers.get("location"), /\/track$/, "nothing left to pay");
  } finally { globalThis.fetch = real; forgetTabs(); }
});

test("women's sizes with their own columns: only the sizes on the shelf can be bought, and the sale comes off that column", async () => {
  for (const r of sheet) r.push(...(r[0] === "Model" ? ["35", "36", "37", "38"] : ["", "", "", ""]));
  sheet.splice(4, 0, ["Series", "Series 001 White and grey", "White", "Sneakers", "", "", "", "", "", "", 2, 1, "", "", 1]);
  const { decrementStock } = await import("../lib/sheets.js");
  const buy = async (size) => (await checkout(req([{ slug: "series-001", colour: "white-and-grey", size, qty: 1 }]))).status;
  assert.equal(await buy(35), 200); assert.equal(await buy(38), 200);
  assert.equal(await buy(36), 409); assert.equal(await buy(39), 409);
  await decrementStock([{ ref: { model: "Series", colourway: "Series 001 White and grey" }, size: 38, qty: 1 }]);
  assert.equal(sheet[4][14], 0); assert.equal(sheet[4][11], 1);
});
