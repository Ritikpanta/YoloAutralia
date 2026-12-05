// server.js (Node hosting): pages, clean URLs, headers, API routing, and that server code is never served.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
let proc;
const env = { ...process.env, PORT: String(PORT) };
for (const k of ["GOOGLE_SERVICE_ACCOUNT_JSON", "STRIPE_SECRET_KEY", "SESSION_SECRET"]) delete env[k];

before(async () => {
  proc = spawn(process.execPath, [fileURLToPath(new URL("../server.js", import.meta.url))], { env, stdio: "pipe" });
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + "/"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start");
});
after(() => proc?.kill());

const get = (p, o = {}) => fetch(BASE + p, { redirect: "manual", ...o });

test("home page and clean URLs", async () => {
  const home = await get("/");
  assert.equal(home.status, 200);
  assert.match(home.headers.get("content-type"), /text\/html/);
  assert.match(await home.text(), /YOLO/);
  assert.equal((await get("/shop")).status, 200);
  assert.equal((await get("/yolo-admin")).status, 200);
});

test("old-style addresses redirect like Vercel", async () => {
  const a = await get("/shop.html?x=1");
  assert.equal(a.status, 308); assert.equal(a.headers.get("location"), "/shop?x=1");
  const b = await get("/shop/");
  assert.equal(b.status, 308); assert.equal(b.headers.get("location"), "/shop");
  assert.equal((await get("/index.html")).headers.get("location"), "/");
});

test("headers from vercel.json are applied", async () => {
  const r = await get("/");
  assert.equal(r.headers.get("x-frame-options"), "SAMEORIGIN");
  assert.equal(r.headers.get("x-content-type-options"), "nosniff");
  const adm = await get("/yolo-admin");
  assert.equal(adm.headers.get("cache-control"), "no-store");
  assert.match(adm.headers.get("x-robots-tag"), /noindex/);
});

test("assets and browser modules are served, with revalidation", async () => {
  const r = await get("/assets/css/styles.css");
  assert.equal(r.status, 200);
  assert.match(r.headers.get("content-type"), /text\/css/);
  const again = await get("/assets/css/styles.css", { headers: { "if-none-match": r.headers.get("etag") } });
  assert.equal(again.status, 304);
  assert.equal((await get("/lib/catalog.js")).status, 200);
  assert.equal((await get("/lib/shop-config.js")).status, 200);
});

test("server code and config are never served", async () => {
  for (const p of ["/api/admin.js", "/lib/sheets.js", "/lib/auth.js", "/lib/stripe.js", "/server.js", "/package.json",
    "/vercel.json", "/.git/config", "/.env", "/tests/api.test.js", "/tools/tryon/snapshot_version.py", "/README.md",
    "/assets/../lib/sheets.js", "/%2e%2e/etc/passwd"]) {
    const r = await get(p);
    assert.ok(r.status === 404 || r.status === 400, `${p} -> ${r.status}`);
  }
});

test("unknown pages get the 404 page", async () => {
  const r = await get("/no-such-page");
  assert.equal(r.status, 404);
  assert.match(r.headers.get("content-type"), /text\/html/);
});

test("API routes reach the handlers", async () => {
  const cat = await get("/api/catalog");
  assert.equal(cat.status, 200);
  assert.ok(Array.isArray((await cat.json()).products));
  const stock = await (await get("/api/stock?all=1")).json();
  assert.equal(stock.live, false);                       // no Google credentials in tests
  assert.equal((await get("/api/checkout")).status, 405);
  const post = await get("/api/checkout", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  assert.ok(post.status >= 400 && post.status < 600);
  assert.equal((await get("/api/nope")).status, 404);
});
