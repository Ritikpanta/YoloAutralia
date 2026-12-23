// Offline tests for promo codes: admin create/switch off, the cart's Apply button, checkout (Stripe mocked).
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_x", SESSION_SECRET: "x".repeat(48), GOOGLE_CLIENT_ID: "c", ADMIN_EMAILS: "boss@yolo.example", SITE_URL: "https://yolo.example" });

let codes, coupons, sessions, failCreate;
const ok = (b, status = 200) => new Response(JSON.stringify(b), { status });
globalThis.fetch = async (url, o = {}) => {
  const u = new URL(url), path = u.pathname.replace("/v1/", ""), f = new URLSearchParams(o.body || "");
  if (u.host !== "api.stripe.com") throw new Error("unexpected fetch " + url);
  if (path === "checkout/sessions") { sessions.push(f); return ok({ id: "cs", url: "https://checkout.stripe.com/x" }); }
  assert.equal(o.headers["Stripe-Version"], "2025-09-30.clover");
  if (path === "coupons") { const c = { id: "cp" + coupons.length, percent_off: +f.get("percent_off") || null, amount_off: +f.get("amount_off") || null, currency: f.get("currency") }; coupons.push(c); return ok(c); }
  if (path.startsWith("coupons/") && o.method === "DELETE") { coupons = coupons.filter((c) => c.id !== path.slice(8)); return ok({}); }
  if (path === "promotion_codes" && o.method === "POST") {
    if (failCreate) return ok({ error: { message: "An active promotion code with that code already exists." } }, 400);
    assert.equal(f.get("promotion[type]"), "coupon");
    const p = { id: "promo_" + codes.length, code: f.get("code"), active: true, promotion: { coupon: coupons.find((c) => c.id === f.get("promotion[coupon]")) }, times_redeemed: 0,
      max_redemptions: +f.get("max_redemptions") || null, expires_at: +f.get("expires_at") || null, restrictions: { minimum_amount: +f.get("restrictions[minimum_amount]") || null } };
    codes.push(p); return ok(p);
  }
  if (path === "promotion_codes") { assert.equal(u.searchParams.get("expand[]"), "data.promotion.coupon"); const c = u.searchParams.get("code"); return ok({ data: codes.filter((p) => !c || (p.code === c && p.active)) }); }
  const p = codes.find((x) => path === "promotion_codes/" + x.id); p.active = f.get("active") === "true"; return ok(p);
};
const { makeSession } = await import("../lib/auth.js");
const admin = await import("../api/admin.js");
const { POST: apply } = await import("../api/promo.js");
const { POST: checkout } = await import("../api/checkout.js");
const { endOfDaySydney } = await import("../lib/promo-codes.js");
const { SHOP } = await import("../lib/shop-config.js"); SHOP.saleEvent.active = false;
const O = "https://yolo.example", cookie = "yolo_admin=" + makeSession({ email: "boss@yolo.example" }, "admin").value;
let ip = 0;
const post = (path, body, c) => new Request(O + path, { method: "POST", headers: { origin: O, "x-forwarded-for": "ip" + ip, ...(c ? { cookie: c } : {}) }, body: JSON.stringify(body) });
const make = (b) => admin.POST(post("/api/admin?a=promo-create", b, cookie));
const items = [{ slug: "odin", colour: "patent-tan", size: 41, qty: 1 }];   // A$90
beforeEach(() => { codes = []; coupons = []; sessions = []; failCreate = false; ip++; });

test("only admins can list, make or switch codes", async () => {
  assert.equal((await admin.POST(post("/api/admin?a=promo-create", { code: "FREE", type: "percent", value: 50 }))).status, 401);
  assert.equal((await admin.GET(new Request(O + "/api/admin?a=promo-codes"))).status, 401);
  assert.equal(codes.length, 0);
});
test("make a code, apply it in the cart, and checkout charges the discount", async () => {
  assert.equal((await make({ code: " welcome 10", type: "percent", value: "10", minSpend: "", maxUses: "50", expires: "" })).status, 200);
  const list = await (await admin.GET(new Request(O + "/api/admin?a=promo-codes", { headers: { cookie } }))).json();
  assert.equal(list.codes[0].code, "WELCOME10"); assert.equal(list.codes[0].status, "Active");
  assert.deepEqual(await (await apply(post("/api/promo", { code: "welcome10", items }))).json(), { code: "WELCOME10", type: "percent", value: 10, minSpend: 0 });
  assert.equal((await checkout(post("/api/checkout", { items, promo: "welcome10" }))).status, 200);
  assert.equal(sessions[0].get("discounts[0][promotion_code]"), "promo_0");
  assert.equal(sessions[0].get("allow_promotion_codes"), null);
  assert.equal(sessions[0].get("metadata[promo]"), "WELCOME10");
  await checkout(post("/api/checkout", { items }));
  assert.equal(sessions[1].get("allow_promotion_codes"), "true");
});
test("switched-off, used-up, expired, unknown and under-minimum codes are refused, also at checkout", async () => {
  await make({ code: "BIG20", type: "amount", value: 20, minSpend: 150 });
  let r = await apply(post("/api/promo", { code: "BIG20", items }));
  assert.equal(r.status, 400); assert.match((await r.json()).error, /A\$150/);
  await make({ code: "TEN", type: "percent", value: 10, maxUses: 1 });
  codes[1].times_redeemed = 1; assert.equal((await apply(post("/api/promo", { code: "TEN", items }))).status, 400);
  codes[1].times_redeemed = 0; codes[1].expires_at = 1000; assert.equal((await apply(post("/api/promo", { code: "TEN", items }))).status, 400);
  codes[1].expires_at = null;
  await admin.POST(post("/api/admin?a=promo-active", { id: "promo_1", active: false }, cookie));
  r = await checkout(post("/api/checkout", { items, promo: "TEN" }));
  assert.equal(r.status, 400); assert.equal((await r.json()).promoInvalid, true); assert.equal(sessions.length, 0);
  assert.equal((await apply(post("/api/promo", { code: "NOPE", items }))).status, 400);
});
test("100% off and dollar codes with no minimum are allowed", async () => {
  assert.equal((await make({ code: "RITIK100", type: "percent", value: 100, maxUses: 1 })).status, 200);
  assert.equal((await make({ code: "OFF60", type: "amount", value: 60 })).status, 200);
  assert.equal((await checkout(post("/api/checkout", { items, promo: "ritik100" }))).status, 200);
  assert.equal(sessions[0].get("discounts[0][promotion_code]"), "promo_0");
});
test("bad input is refused; a failed create leaves nothing behind", async () => {
  for (const b of [{ code: "A" }, { code: "OK<>1", value: 10 }, { code: "ALL", value: 101 }, { code: "ZERO", value: 0 }, 
    { code: "OLD", value: 10, expires: "2020-01-01" }, { code: "HALF", value: 10, maxUses: "1.5" }, { code: "NEG", value: 10, minSpend: -5 }]) assert.equal((await make(b)).status, 400, JSON.stringify(b));
  assert.equal(coupons.length, 0);
  failCreate = true; const r = await make({ code: "DUP", value: 10 });
  assert.match((await r.json()).error, /already exists/); assert.equal(coupons.length, 0);
});
test("guessing codes is rate limited; end dates finish at Sydney midnight in and out of daylight saving", async () => {
  let last; for (let i = 0; i < 21; i++) last = await apply(post("/api/promo", { code: "GUESS" + i, items }));
  assert.equal(last.status, 429);
  assert.equal(new Date(endOfDaySydney("2026-12-31") * 1000).toISOString(), "2026-12-31T12:59:59.000Z");
  assert.equal(new Date(endOfDaySydney("2027-07-01") * 1000).toISOString(), "2027-07-01T13:59:59.000Z");
  assert.equal(endOfDaySydney("2027-02-31"), null);
});
