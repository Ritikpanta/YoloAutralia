/* YOLO store admin (/yolo-admin). Google sign-in for listed admin emails only; every request is checked on the
   server (api/admin.js). Reads and writes the Yolo_StockRecord Google Sheet: Master Inventory (stock), Web Orders
   (sales), Website Products (product edits), Customers, Admin Log. */
import { parseCommand, suggest, describe, COMMANDS, SIZES as CMD_SIZES } from "/lib/stock-command.js?v=2";
const root = document.getElementById("admin-root");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const aud = (n, dp = 0) => "A$" + Number(n || 0).toLocaleString("en-AU", { minimumFractionDigits: dp, maximumFractionDigits: dp });
const SIZES = CMD_SIZES;                                  // every size column in the sheet
const made = (r, s) => !r.range || r.range.includes(s);   // is this colour made in size s?
const CATS = { loafers: "Loafers", formals: "Formals", sneakers: "Sneakers", boots: "Boots" };
const api = async (a, body, qs = "") => {
  const res = await fetch(`/api/admin?a=${a}${qs}`, body === undefined ? { credentials: "same-origin" } :
    { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && a !== "login") { signInScreen("Your session ended. Please sign in again."); throw new Error("signed out"); }
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
};
let me = null, cfg = {}, view = "overview", inventoryRows = [];

// ---------------- sign in ----------------
function signInScreen(msg = "") {
  root.className = "adm-login";
  root.innerHTML = `
    <div class="adm-login-card">
      <div class="adm-logo" aria-hidden="true"><span>Y</span><span>O</span><span>L</span><span>O</span></div>
      <h1>Store admin</h1>
      <p>Sign in with the Google account you were given admin access with.</p>
      <div data-o="g" class="adm-g"></div>
      <p class="adm-err" role="alert">${esc(msg)}</p>
      ${cfg.ready ? "" : `<p class="adm-note">Admin sign-in isn't switched on yet. It needs SESSION_SECRET, GOOGLE_CLIENT_ID, ADMIN_EMAILS and GOOGLE_SERVICE_ACCOUNT_JSON set on Vercel, and the stock sheet shared with the service account.</p>`}
    </div>`;
  if (!cfg.google) return;
  const draw = () => {
    google.accounts.id.initialize({ client_id: cfg.google, ux_mode: "popup", callback: async ({ credential }) => {
      try { me = (await api("login", { credential })).admin; shell(); } catch (e) { root.querySelector(".adm-err").textContent = e.message; }
    } });
    google.accounts.id.renderButton(root.querySelector('[data-o="g"]'), { theme: "filled_black", size: "large", shape: "pill", text: "signin_with", width: 300 });
  };
  if (window.google?.accounts?.id) draw();
  else { const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = draw; document.head.append(s); }
}

// ---------------- layout ----------------
const NAV = [["overview", "Overview"], ["orders", "Orders"], ["inventory", "Inventory"], ["products", "Products"], ["promotions", "Promotions"], ["codes", "Promo codes"], ["customers", "Customers"], ["log", "Activity"], ["3d", "3D model"]];
function shell() {
  root.className = "adm";
  root.innerHTML = `
    <aside class="adm-side">
      <a class="adm-brand" href="/" title="View the shop"><span class="adm-logo" aria-hidden="true"><span>Y</span><span>O</span><span>L</span><span>O</span></span><b>Admin</b></a>
      <nav>${NAV.map(([k, l]) => `<button type="button" data-v="${k}" aria-current="${k === view}">${l}</button>`).join("")}</nav>
      <div class="adm-me"><span>${esc(me.name || me.email)}</span><small>${esc(me.email)}</small><button type="button" data-a="out">Sign out</button></div>
    </aside>
    <main class="adm-main" id="adm-main"></main>
    <div class="adm-toast" role="status" aria-live="polite"></div>`;
  root.querySelectorAll("[data-v]").forEach((b) => b.addEventListener("click", () => go(b.dataset.v)));
  root.querySelector('[data-a="out"]').addEventListener("click", async () => { await api("logout", {}).catch(() => {}); me = null; signInScreen(); });
  go(location.hash.slice(1) || "overview");
}
function go(v) {
  if (!NAV.some(([k]) => k === v)) v = "overview";
  view = v; history.replaceState(null, "", "#" + v);
  root.querySelectorAll("[data-v]").forEach((b) => b.setAttribute("aria-current", String(b.dataset.v === v)));
  const main = document.getElementById("adm-main");
  main.innerHTML = `<p class="adm-loading">Loading…</p>`;
  ({ overview, orders, inventory, products, promotions, codes, customers, log, "3d": threeD })[v](main).catch((e) => { if (e.message !== "signed out") main.innerHTML = `<p class="adm-err">${esc(e.message)}</p>`; });
}
function toast(t) { const el = root.querySelector(".adm-toast"); el.textContent = t; el.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => el.classList.remove("on"), 3500); }
const head = (title, sub = "", right = "") => `<header class="adm-head"><div><h1>${title}</h1>${sub ? `<p>${sub}</p>` : ""}</div><div class="adm-head-r">${right}</div></header>`;

// ---------------- 3D model (hidden from customers until it's right) ----------------
// Each version is a frozen copy of the try-on page at that point (tools/tryon/snapshot_version.py); "current" runs
// the live code in assets/js/walker3d.js. The preview pages only show themselves to a signed-in admin.
const VERSIONS_3D = [
  ["current", "Current (live code)", "Standing model; picking a shoe changes the shoes on the model. 5 Dec 2026"],
  ["v5-rebuild", "Rebuilt model and studio shoes", "Walk and stand, studio sneaker/derby. 25 Nov 2026"],
  ["v4-standing", "Standing model, cloth and skin", "Standing by default, walk optional. 25 Nov 2026"],
  ["v3-walker", "First realistic model, with walk", "Women's and men's models, casual/formal. 25 Nov 2026"],
  ["v2-mannequin", "Sculpted mannequin with tee and trousers", "Mannequin with a 3D shoe and to-scale foot. 24 Nov 2026"],
  ["v1-first-draft", "First draft: mannequin wearing a 3D shoe", "The first version. 24 Nov 2026"],
];
async function threeD(main) {
  const opt = (sel) => VERSIONS_3D.map(([k, l]) => `<option value="${k}" ${k === sel ? "selected" : ""}>${esc(l)}</option>`).join("");
  const frame = (k) => `<iframe class="adm-3d-frame" src="/yolo-admin-3d-${k}" title="3D preview: ${esc(k)}" loading="lazy"></iframe>`;
  main.innerHTML = head("3D model", "Hidden from customers. Only admins can open these previews. Compare the versions here; when one is right we put it back on the Try on page.") + `
    <section class="adm-card adm-3d-list">
      <h2>Versions</h2>
      <ul>${VERSIONS_3D.map(([k, l, d]) => `<li><div><b>${esc(l)}</b><small>${esc(d)}</small></div><a class="adm-btn" href="/yolo-admin-3d-${k}" target="_blank" rel="noopener">Open full page</a></li>`).join("")}</ul>
    </section>
    <section class="adm-card">
      <h2>Side by side</h2>
      <div class="adm-3d-compare">
        <div><select data-side="0" aria-label="Left version">${opt("v1-first-draft")}</select>${frame("v1-first-draft")}</div>
        <div><select data-side="1" aria-label="Right version">${opt("current")}</select>${frame("current")}</div>
      </div>
    </section>`;
  main.querySelectorAll(".adm-3d-compare select").forEach((s) => s.addEventListener("change", () => {
    s.nextElementSibling.src = `/yolo-admin-3d-${s.value}`;
  }));
}

// ---------------- charts (SVG, single series, hover tooltips) ----------------
function barChart(points, { fmt = (v) => v, label = (p) => p.x, height = 220, title = "", width = 760 } = {}) {
  const W = width, H = height, L = 52, R = 10, T = 12, B = 30;
  const max = Math.max(1, ...points.map((p) => p.y));
  const nice = (m) => { const e = Math.pow(10, Math.floor(Math.log10(m))); return Math.ceil(m / e / (m / e > 5 ? 2 : 1)) * e * (m / e > 5 ? 2 : 1); };
  const top = nice(max), n = points.length, slot = (W - L - R) / Math.max(1, n), bw = Math.max(2, Math.min(28, slot - 2));
  const y = (v) => T + (H - T - B) * (1 - v / top);
  const ticks = [0, top / 2, top];
  const every = Math.ceil(n / 8);
  return `<figure class="adm-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}">
    ${ticks.map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" class="grid"/><text x="${L - 8}" y="${y(t) + 4}" text-anchor="end" class="ax">${esc(fmt(t))}</text>`).join("")}
    ${points.map((p, i) => {
      const x = L + i * slot + (slot - bw) / 2, h = Math.max(0, y(0) - y(p.y)), r = Math.min(4, bw / 2, h);
      const path = h > 0 ? `M${x},${y(0)} V${y(p.y) + r} Q${x},${y(p.y)} ${x + r},${y(p.y)} H${x + bw - r} Q${x + bw},${y(p.y)} ${x + bw},${y(p.y) + r} V${y(0)} Z` : "";
      return `<g class="bar" data-tip="${esc(label(p))}: ${esc(fmt(p.y))}"><rect x="${L + i * slot}" y="${T}" width="${slot}" height="${H - T - B}" fill="transparent"/>${path ? `<path d="${path}"/>` : ""}</g>
        ${i % every === 0 ? `<text x="${x + bw / 2}" y="${H - 10}" text-anchor="middle" class="ax">${esc(p.short || p.x)}</text>` : ""}`;
    }).join("")}
    <line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" class="base"/>
  </svg><div class="adm-tip" hidden></div></figure>`;
}
function hbars(items, fmt) {
  const max = Math.max(1, ...items.map((i) => i.v));
  return `<ul class="adm-hbars">${items.map((i) => `<li data-tip="${esc(i.k)}: ${esc(fmt(i.v))}"><span class="k">${esc(i.k)}</span><span class="bar"><i style="width:${(i.v / max) * 100}%"></i></span><b>${esc(fmt(i.v))}</b></li>`).join("")}</ul>`;
}
function wireTips(scope) {
  scope.querySelectorAll(".adm-chart").forEach((fig) => {
    const tip = fig.querySelector(".adm-tip");
    fig.querySelectorAll(".bar").forEach((g) => {
      g.addEventListener("pointerenter", () => { tip.textContent = g.dataset.tip; tip.hidden = false; g.classList.add("on"); });
      g.addEventListener("pointermove", (e) => { const r = fig.getBoundingClientRect(); tip.style.left = `${e.clientX - r.left}px`; tip.style.top = `${e.clientY - r.top - 12}px`; });
      g.addEventListener("pointerleave", () => { tip.hidden = true; g.classList.remove("on"); });
    });
  });
}
const delta = (now, prev, unit = "") => {
  if (!prev) return now ? `<span class="d up">new this period</span>` : `<span class="d">no change</span>`;
  const p = ((now - prev) / prev) * 100;
  return `<span class="d ${p >= 0 ? "up" : "down"}">${p >= 0 ? "▲" : "▼"} ${Math.abs(p).toFixed(0)}% vs previous${unit}</span>`;
};
const LEVEL = { urgent: ["Act now", "urgent"], warn: ["This week", "warn"], tip: ["Idea", "tip"], ok: ["All good", "ok"] };
const catName = (c) => CATS[c] || (c === "unlinked" ? "Not on the website" : c || "—");

// shade for a stock count: 0 = empty, then lighter → darker
function heat(n, max) {
  if (!n) return `class="z"`;
  const t = Math.min(1, n / Math.max(3, max));
  return `style="--a:${(0.12 + t * 0.78).toFixed(2)}"${t > 0.55 ? ` class="dk"` : ""}`;
}
function stockMap(rows) {
  const sized = rows.filter((r) => r.sized);
  const max = Math.max(1, ...sized.flatMap((r) => SIZES.map((s) => r.sizes[s] || 0)));
  const groups = new Map(); for (const r of sized) { if (!groups.has(r.model)) groups.set(r.model, []); groups.get(r.model).push(r); }
  return `<div class="adm-heat-wrap"><table class="adm-heat"><thead><tr><th>Shoe</th>${SIZES.map((s) => `<th>EU ${s}</th>`).join("")}<th>Total</th></tr></thead><tbody>
    ${[...groups.entries()].map(([m, list]) => list.map((r, i) => `<tr${i === 0 ? ` class="first"` : ""}>
      <th scope="row">${i === 0 ? `<b>${esc(m)}</b>` : ""}<span>${r.hex ? `<i class="sw" style="background:${esc(r.hex)}"></i>` : ""}${esc(r.colourway)}</span></th>
      ${SIZES.map((s) => `<td ${heat(r.sizes[s], max)} title="${esc(r.model)} ${esc(r.colourway)} EU ${s}: ${r.sizes[s] || 0} pair${r.sizes[s] === 1 ? "" : "s"}">${r.sizes[s] || "–"}</td>`).join("")}
      <td class="tot">${r.total}</td></tr>`).join("")).join("")}
  </tbody></table></div>
  <p class="adm-legend"><span><i class="z"></i>none left</span><span><i style="--a:.25"></i>1–2</span><span><i style="--a:.55"></i>a few</span><span><i class="dk" style="--a:.9"></i>plenty</span></p>`;
}
function insightsList(list) {
  return `<ul class="adm-ins">${list.map((i) => `<li class="${LEVEL[i.level][1]}">
    <span class="lvl">${LEVEL[i.level][0]}</span>
    <div><b>${esc(i.title)}</b><p>${esc(i.detail)}</p></div>
    ${i.view ? `<button type="button" class="adm-btn sm" data-go="${i.view}">Open ${esc(NAV.find(([k]) => k === i.view)?.[1] || i.view)}</button>` : ""}</li>`).join("")}</ul>`;
}
function statusStrip(h) {
  const chip = (ok, good, bad, warn) => `<li class="${ok === "warn" ? "warn" : ok ? "good" : "bad"}"><i></i>${ok === "warn" ? warn : ok ? good : bad}</li>`;
  return `<ul class="adm-status" aria-label="Store status">
    ${chip(h.payments && h.stripeOk === false ? false : h.payments ? (h.testMode ? "warn" : true) : false, "Payments live", h.payments ? "Payments set up wrongly" : "Payments not connected", "Payments in test mode")}
    ${chip(h.webhook, "Orders recorded automatically", "Orders not recorded")}
    ${chip(h.sheet, "Stock sheet connected", "Stock sheet not connected")}
    ${chip(h.gst, "GST on receipts", "No GST on receipts")}
  </ul>`;
}
function pairedBars(items) {
  // sold share vs stock share per size, both as % so they compare
  return `<ul class="adm-pair">${items.map((i) => `<li><span class="k">${esc(i.k)}</span>
    <span class="bars"><span class="b sold" style="width:${i.a}%" title="${i.a.toFixed(0)}% of pairs sold"></span><span class="b stock" style="width:${i.b}%" title="${i.b.toFixed(0)}% of stock"></span></span>
    <small>${i.a.toFixed(0)}% / ${i.b.toFixed(0)}%</small></li>`).join("")}</ul>
    <p class="adm-legend"><span><i class="sold"></i>share of pairs sold</span><span><i class="stock"></i>share of stock on hand</span></p>`;
}

// ---------------- views ----------------
let days = 30;
async function overview(main) {
  const d = await api("dashboard", undefined, `&days=${days}`);
  const k = d.kpis, h = d.health;
  const per = { day: "day", week: "week", month: "month" }[d.unit];
  const series = d.series.map((s) => {
    const dt = new Date(s.key.length === 7 ? s.key + "-01T00:00" : s.key + "T00:00");
    const short = d.unit === "month" ? dt.toLocaleDateString("en-AU", { month: "short" }) : dt.toLocaleDateString("en-AU", { day: "numeric", month: "short" });
    return { x: s.key, y: s.revenue, orders: s.orders, short: d.unit === "week" ? "wk " + short : short };
  });
  const sizedStock = SIZES.reduce((n, s) => n + d.stockBySize[s], 0) || 1, sizedSold = SIZES.reduce((n, s) => n + (d.sizeMix[s] || 0), 0);
  const period = days === 365 ? "12 months" : `${days} days`;
  const noSalesWhy = !h.payments ? "Checkout isn't connected to Stripe yet, so nothing can be sold online. The first box above says what's needed."
    : !h.webhook ? "Payments can go through, but without the webhook orders aren't written to the sheet, so they won't show here."
    : h.testMode ? "The shop is in Stripe test mode. Test orders (card 4242 4242 4242 4242) will appear here." : "Paid orders appear here as soon as Stripe confirms them.";

  main.innerHTML = head("Overview", `Last ${period} · sales from Web Orders, stock from Master Inventory · updated ${new Date().toLocaleTimeString("en-AU", { hour: "numeric", minute: "2-digit" })}`,
    `<div class="adm-seg">${[7, 30, 90, 365].map((n) => `<button type="button" data-d="${n}" aria-pressed="${n === days}">${n === 365 ? "12 months" : n + " days"}</button>`).join("")}</div>
     <button class="adm-btn sm" type="button" data-a="refresh">Refresh</button>`) + `
    ${statusStrip(h)}
    <section class="adm-kpis">
      <div class="kpi"><span>Revenue</span><b>${aud(k.revenue)}</b>${delta(k.revenue, k.revenuePrev)}<small>incl. GST, before Stripe fees</small></div>
      <div class="kpi"><span>Orders</span><b>${k.orders}</b>${delta(k.orders, k.ordersPrev)}<small>${k.allTimeOrders} all time</small></div>
      <div class="kpi"><span>Average order</span><b>${k.orders ? aud(k.aov) : "—"}</b><small>free shipping from ${aud(d.freeOver)}</small></div>
      <div class="kpi"><span>Pairs sold</span><b>${k.units}</b>${delta(k.units, k.unitsPrev)}</div>
      <div class="kpi"><span>Pairs in stock</span><b>${k.stockPairs}</b><small>worth ${aud(k.stockRetail)} at shop prices</small></div>
      <div class="kpi ${k.soldOut ? "alert" : ""}"><span>Colourways sold out</span><b>${k.soldOut}</b><small>of ${k.colourways} · ${k.products} products live${k.hidden ? `, ${k.hidden} hidden` : ""}</small></div>
    </section>

    <section class="adm-card"><h2>What needs attention <small>worked out from your orders, stock and settings</small></h2>${insightsList(d.insights)}</section>

    <section class="adm-card"><h2>Revenue by ${per} <small>${k.orders ? `${aud(k.revenue)} from ${k.orders} order${k.orders === 1 ? "" : "s"}` : ""}</small></h2>
      ${k.orders ? barChart(series, { fmt: (v) => aud(v), label: (p) => `${p.short} · ${p.orders} order${p.orders === 1 ? "" : "s"}`, title: `Revenue by ${per}` })
        : `<div class="adm-emptybox"><b>No web orders in the last ${period}.</b><p>${noSalesWhy}</p></div>`}</section>

    <div class="adm-2">
      <section class="adm-card"><h2>Pairs in stock by size</h2>
        ${barChart(SIZES.map((s) => ({ x: "EU " + s, y: d.stockBySize[s], short: "EU " + s })), { fmt: (v) => Math.round(v), label: (p) => `${p.x} · ${p.y} pairs`, height: 230, width: 400, title: "Pairs in stock by size" })}
        <p class="adm-help">Across ${d.stock.filter((r) => r.sized).length} colourways stocked by size.${d.stock.some((r) => !r.sized) ? ` ${d.stock.filter((r) => !r.sized).reduce((n, r) => n + r.total, 0)} more pairs are counted in Bulk only.` : ""}</p></section>
      <section class="adm-card"><h2>Stock by category</h2>
        ${hbars(d.categories.map((c) => ({ k: catName(c.category), v: c.pairs, note: c.value })), (v) => `${v} pairs`)}
        <ul class="adm-mini">${d.categories.map((c) => `<li><span>${esc(catName(c.category))}</span><span>${c.colourways} colourway${c.colourways === 1 ? "" : "s"}</span><b>${aud(c.value)}</b></li>`).join("")}</ul></section>
    </div>

    <section class="adm-card"><h2>Stock map <small>every colourway by size · hover a cell for details</small><button class="adm-btn sm push" type="button" data-go="inventory">Edit stock</button></h2>
      ${stockMap(d.stock)}</section>

    <div class="adm-2">
      <section class="adm-card"><h2>Best sellers <small>${period}</small></h2>${d.top.length ? hbars(d.top.map((t) => ({ k: t.label, v: t.units })), (v) => `${v} pair${v === 1 ? "" : "s"}`) : `<p class="adm-empty">Nothing sold in this period yet.</p>`}</section>
      <section class="adm-card"><h2>Sizes: sold vs stocked</h2>${sizedSold ? pairedBars(SIZES.map((s) => ({ k: "EU " + s, a: (d.sizeMix[s] / sizedSold) * 100, b: (d.stockBySize[s] / sizedStock) * 100 })))
        : `<p class="adm-empty">Once orders come in, this compares which sizes sell against which sizes you hold, so you know what to reorder.</p>`}</section>
    </div>

    <section class="adm-card"><h2>Latest orders</h2>${ordersTable(d.recent)}</section>`;
  main.querySelectorAll("[data-d]").forEach((b) => b.addEventListener("click", () => { days = +b.dataset.d; go("overview"); }));
  main.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => go(b.dataset.go)));
  main.querySelector('[data-a="refresh"]').addEventListener("click", () => go("overview"));
  wireTips(main);
}

let ORDER_OPTS = { statuses: [], carriers: [] };
function ordersTable(list, edit = false) {
  if (!list.length) return `<p class="adm-empty">No orders yet. Paid orders appear here (and in the Web Orders tab) as soon as Stripe confirms them.</p>`;
  const opts = (arr, v, blank) => (blank ? `<option value="">${blank}</option>` : "") + arr.map((x) => `<option${x === v ? " selected" : ""}>${esc(x)}</option>`).join("");
  return `<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Order</th><th>Customer</th><th>Items</th><th class="num">Total</th><th>Tracking</th></tr></thead><tbody>
    ${list.map((o) => `<tr data-s="${esc(o.session)}"><td><b>${esc(o.orderNo)}</b><br><small>${esc(o.date)}</small>${/fail|oversold/i.test(o.stock + o.notes) ? `<br><span class="tag bad">${esc(o.stock || "check stock")}</span>` : ""}</td>
      <td><b>${esc(o.name)}</b><br><small>${esc(o.email)}${o.phone ? " · " + esc(o.phone) : ""}</small><br><small>${esc(o.shipTo)}</small></td>
      <td>${esc(o.itemsText)}</td><td class="num">${aud(o.total, 2)}</td>
      ${!edit ? `<td><span class="tag">${esc(o.status)}</span>${o.tracking ? `<br><small>${esc(o.carrier)} ${esc(o.tracking)}</small>` : ""}</td>` : `<td class="trk-edit">
        <select data-f="status" aria-label="Status">${opts(ORDER_OPTS.statuses, o.status)}</select>
        <select data-f="carrier" aria-label="Carrier">${opts(ORDER_OPTS.carriers, o.carrier, "Carrier…")}</select>
        <input data-f="tracking" value="${esc(o.tracking)}" placeholder="Tracking number" aria-label="Tracking number" maxlength="60">
        <label class="adm-check sm"><input type="checkbox" data-f="notify" checked> Email customer</label>
        <button class="adm-btn sm" type="button" data-save>Save</button>
        <small data-o="msg">${o.updated ? "Updated " + esc(o.updated) : ""}</small>
      </td>`}</tr>`).join("")}
  </tbody></table></div>`;
}
function wireOrderEdits(box, list) {
  box.querySelectorAll("[data-save]").forEach((btn) => btn.addEventListener("click", async () => {
    const tr = btn.closest("tr"), g = (f) => tr.querySelector(`[data-f="${f}"]`), msg = tr.querySelector('[data-o="msg"]');
    const body = { session: tr.dataset.s, status: g("status").value, carrier: g("carrier").value, tracking: g("tracking").value, notify: g("notify").checked };
    if (body.tracking && !body.carrier) { msg.textContent = "Choose the carrier for this tracking number."; return; }
    btn.disabled = true; msg.textContent = "Saving…";
    try {
      const r = await api("order-status", body);
      const o = list.find((x) => x.session === body.session); Object.assign(o, { status: body.status, carrier: body.carrier, tracking: body.tracking });
      msg.textContent = r.emailed ? "Saved · customer emailed" : "Saved";
      toast(`${o.orderNo}: ${body.status}${r.emailed ? " — customer emailed" : ""}`);
    } catch (e) { msg.textContent = e.message; }
    btn.disabled = false;
  }));
}
async function orders(main) {
  const d = await api("orders"); const list = d.orders; ORDER_OPTS = { statuses: d.statuses || [], carriers: d.carriers || [] };
  main.innerHTML = head("Orders", `${list.length} paid web orders · set the status and tracking number; the customer sees it on theyolobrand.com.au/track`, `<input class="adm-search" type="search" placeholder="Search order no., name, email, shoe…" aria-label="Search orders">`) + `<section class="adm-card" data-o="t">${ordersTable(list, true)}</section>`;
  const box = main.querySelector('[data-o="t"]'); wireOrderEdits(box, list);
  main.querySelector(".adm-search").addEventListener("input", (e) => {
    const q = e.target.value.toLowerCase();
    const shown = list.filter((o) => JSON.stringify(o).toLowerCase().includes(q));
    box.innerHTML = ordersTable(shown, true); wireOrderEdits(box, shown);
  });
}

async function inventory(main) {
  const d = await api("inventory"); inventoryRows = d.rows;
  const changes = new Map();
  const groups = new Map(); for (const r of d.rows) { if (!groups.has(r.model)) groups.set(r.model, []); groups.get(r.model).push(r); }
  const problems = (r) => r.total === 0 ? "out" : r.sized && SIZES.some((s) => made(r, s) && !r.sizes[s]) ? "gap" : "";
  const thumb = (r) => r.product?.image ? `<img src="${esc(r.product.image)}" alt="" loading="lazy">` : `<span class="noimg">no photo</span>`;
  const catOpts = [...new Set(d.rows.map((r) => r.product?.category || "unlinked"))];

  main.innerHTML = head("Inventory", `${d.rows.length} colourways in ${groups.size} models · edits go straight into the <b>${esc(d.tab)}</b> tab. Use Bulk for styles you don't track by size.`,
    `<input class="adm-search" type="search" placeholder="Search model or colour…" aria-label="Search stock">
     <select class="adm-select" data-o="cat" aria-label="Filter"><option value="">All shoes</option><option value="!problems">Sold out or missing sizes</option>${catOpts.map((c) => `<option value="${esc(c)}">${esc(CATS[c] || (c === "unlinked" ? "Not on the website" : c))}</option>`).join("")}</select>
     <button class="adm-btn sm" type="button" data-a="toggle">Expand all</button>
     <button class="adm-btn primary" type="button" data-a="review" disabled>Review changes</button>`) + `
    ${cmdConsoleHtml()}
    <section class="adm-groups">
    ${[...groups.entries()].map(([model, list]) => {
      const total = list.reduce((n, r) => n + r.total, 0), out = list.filter((r) => r.total === 0).length, gaps = list.filter((r) => problems(r) === "gap").length;
      const names = [...new Set(list.map((r) => r.product?.name).filter(Boolean))];
      const lead = list.find((r) => r.product?.image) || list[0];
      return `<details class="adm-group" data-model="${esc(model.toLowerCase())}" data-cats="${esc([...new Set(list.map((r) => r.product?.category || "unlinked"))].join(" "))}" data-prob="${out || gaps ? 1 : 0}">
        <summary>
          <span class="thumb">${thumb(lead)}</span>
          <span class="t"><b>${esc(model)}</b><small>${names.length ? esc(names.join(" · ")) : "Not linked to a website product"}${lead.product ? " · " + esc(CATS[lead.product.category] || lead.product.category) : ""}</small></span>
          <span class="sw-row">${list.map((r) => `<i class="sw" style="background:${esc(r.product?.hex || "#ddd")}" title="${esc(r.colourway)}"></i>`).join("")}</span>
          <span class="meta">${list.length} colour${list.length === 1 ? "" : "s"}</span>
          <span class="meta"><b>${total}</b> pairs</span>
          <span class="flags">${out ? `<span class="tag bad">${out} sold out</span>` : ""}${gaps ? `<span class="tag warn">${gaps} with size gaps</span>` : ""}${!out && !gaps ? `<span class="tag good">all sizes in</span>` : ""}</span>
          <span class="chev" aria-hidden="true"></span>
        </summary>
        <div class="adm-table-wrap"><table class="adm-table adm-stock"><thead><tr><th>Shoe</th><th>Colourway</th>${SIZES.map((s) => `<th class="num">EU ${s}</th>`).join("")}<th class="num">Bulk</th><th class="num">Total</th></tr></thead>
        <tbody>${list.map((r) => `<tr data-row="${r.rowNumber}" data-q="${esc((r.model + " " + r.colourway + " " + (r.product?.name || "")).toLowerCase())}" class="${problems(r)}">
          <td class="shoe">${r.product ? `<a href="/product?m=${esc(r.product.slug)}" target="_blank" rel="noopener" title="Open on the website">${thumb(r)}<span><b>${esc(r.product.name)}</b><small>${r.product.hidden ? "hidden from shop" : "view in shop ↗"}</small></span></a>` : `${thumb(r)}<span><small>not on the website</small></span>`}</td>
          <td><span class="cw">${r.product?.hex ? `<i class="sw" style="background:${esc(r.product.hex)}"></i>` : ""}${esc(r.colourway)}</span></td>
          ${SIZES.map((s) => `<td class="num"><input type="number" min="0" max="9999" step="1" inputmode="numeric" value="${r.sizes[s]}" data-size="${s}" class="${r.sized && made(r, s) && !r.sizes[s] ? "zero" : ""}" aria-label="${esc(r.model)} ${esc(r.colourway)} EU ${s}"></td>`).join("")}
          <td class="num"><input type="number" min="0" max="9999" step="1" inputmode="numeric" value="${r.bulk}" data-size="bulk" aria-label="${esc(r.model)} ${esc(r.colourway)} bulk"></td>
          <td class="num tot">${r.total}</td></tr>`).join("")}</tbody></table></div>
      </details>`;
    }).join("")}
    </section>
    <dialog class="adm-dialog" data-o="dlg"></dialog>`;

  const btn = main.querySelector('[data-a="review"]');
  const refreshBtn = () => { btn.disabled = !changes.size; btn.textContent = changes.size ? `Review ${changes.size} change${changes.size === 1 ? "" : "s"}` : "Review changes"; };
  main.querySelectorAll(".adm-groups tbody input").forEach((inp) => inp.addEventListener("input", () => {
    const tr = inp.closest("tr"), r = inventoryRows.find((x) => x.rowNumber === +tr.dataset.row);
    const size = inp.dataset.size, before = size === "bulk" ? r.bulk : r.sizes[size], v = Math.max(0, Math.floor(+inp.value || 0));
    const key = `${r.rowNumber}:${size}`;
    if (v === before) changes.delete(key); else changes.set(key, { rowNumber: r.rowNumber, size, value: v, before, label: `${r.model} / ${r.colourway} ${size === "bulk" ? "Bulk" : "EU " + size}` });
    inp.classList.toggle("changed", v !== before);
    const vals = [...tr.querySelectorAll("input")].map((i) => Math.max(0, Math.floor(+i.value || 0)));
    tr.querySelector(".tot").textContent = vals.slice(0, SIZES.length).reduce((a, b) => a + b, 0) || vals[SIZES.length];
    refreshBtn();
  }));

  // a command changed these rows on the server: show the new numbers in the table without reloading
  const applyRows = (list) => {
    let dropped = 0;
    for (const u of list) {
      const r = inventoryRows.find((x) => x.rowNumber === u.rowNumber); if (!r) continue;
      Object.assign(r, { sizes: u.sizes, bulk: u.bulk, retail: u.retail });
      r.sized = Object.values(r.sizes).some((n) => n > 0) || r.bulk === 0;
      r.total = r.sized ? SIZES.reduce((n, s) => n + (r.sizes[s] || 0), 0) : r.bulk;
      for (const k of [...changes.keys()]) if (k.startsWith(r.rowNumber + ":")) { changes.delete(k); dropped++; }
      const tr = main.querySelector(`.adm-groups tr[data-row="${r.rowNumber}"]`); if (!tr) continue;
      tr.querySelectorAll("input").forEach((i) => { const s = i.dataset.size; i.value = s === "bulk" ? r.bulk : r.sizes[s]; i.classList.remove("changed"); i.classList.toggle("zero", s !== "bulk" && r.sized && made(r, +s) && !r.sizes[s]); });
      tr.querySelector(".tot").textContent = r.total;
      tr.className = problems(r);
      tr.classList.add("flash"); setTimeout(() => tr.classList.remove("flash"), 1600);
    }
    refreshBtn();
    return dropped;
  };
  wireCmdConsole(main, { applyRows, pending: () => changes.size, categories: d.categories || [] });

  // search + filter: a group shows if any of its rows match; matching groups open so you see the row
  const search = main.querySelector(".adm-search"), cat = main.querySelector('[data-o="cat"]');
  const apply = () => {
    const q = search.value.trim().toLowerCase(), f = cat.value;
    main.querySelectorAll(".adm-group").forEach((g) => {
      let any = false;
      g.querySelectorAll("tbody tr").forEach((tr) => {
        const okQ = !q || tr.dataset.q.includes(q) || g.dataset.model.includes(q);
        const okF = !f || (f === "!problems" ? tr.classList.contains("out") || tr.classList.contains("gap") : g.dataset.cats.split(" ").includes(f));
        tr.hidden = !(okQ && okF); any ||= !tr.hidden;
      });
      g.hidden = !any;
      if (q || f === "!problems") g.open = any;
    });
  };
  search.addEventListener("input", apply); cat.addEventListener("change", apply);
  const tog = main.querySelector('[data-a="toggle"]');
  tog.addEventListener("click", () => {
    const open = tog.textContent === "Expand all";
    main.querySelectorAll(".adm-group:not([hidden])").forEach((g) => { g.open = open; });
    tog.textContent = open ? "Collapse all" : "Expand all";
  });

  btn.addEventListener("click", () => {
    const dlg = main.querySelector('[data-o="dlg"]');
    dlg.innerHTML = `<h2>Save these stock changes?</h2><p>They'll be written to the Google Sheet now and the shop will use them within a minute.</p>
      <ul class="adm-list">${[...changes.values()].map((c) => `<li>${esc(c.label)} <em>${c.before} → <b>${c.value}</b></em></li>`).join("")}</ul>
      <div class="adm-row"><button class="adm-btn" type="button" data-x="cancel">Cancel</button><button class="adm-btn primary" type="button" data-x="ok">Save to sheet</button></div>`;
    dlg.showModal();
    dlg.querySelector('[data-x="cancel"]').onclick = () => dlg.close();
    dlg.querySelector('[data-x="ok"]').onclick = async (e) => {
      e.target.disabled = true;
      try { const r = await api("inventory", { changes: [...changes.values()] }); dlg.close(); toast(`Saved ${r.changed} change${r.changed === 1 ? "" : "s"} to the sheet.`); go("inventory"); }
      catch (err) { e.target.disabled = false; dlg.querySelector("p").textContent = err.message; }
    };
  });
}

// ---------------- command bar (Inventory) ----------------
// Type "/add 3 axel brown 42" instead of editing cells. Parsing: lib/stock-command.js. Saving: api/admin.js a=stock-cmd.
const cmdLog = [], cmdHistory = [];
let lastUndo = null, slashKeyWired = false;
try { cmdHistory.push(...JSON.parse(localStorage.getItem("yolo-cmd-history") || "[]").slice(-50)); } catch {}
const cmdMsgHtml = (m) => `<li class="${m.who} ${m.kind || ""}"><span class="who">${m.who === "you" ? esc(me?.name?.split(" ")[0] || "You") : "Stock bot"}</span>
  <div class="body">${m.html}</div></li>`;
// The stock console can be folded away; the choice is remembered in this browser.
const CMD_OPEN_KEY = "yolo-admin-cmd-open";
const cmdOpen = () => { try { return localStorage.getItem(CMD_OPEN_KEY) !== "0"; } catch { return true; } };
function setCmdOpen(open) {
  try { localStorage.setItem(CMD_OPEN_KEY, open ? "1" : "0"); } catch {}
  const box = document.querySelector(".adm-cmd"); if (!box) return;
  box.classList.toggle("closed", !open);
  box.querySelector(".adm-cmd-body").hidden = !open;
  box.querySelector(".adm-cmd-toggle").setAttribute("aria-expanded", String(open));
}
function cmdConsoleHtml() {
  const intro = `Type a command and press Enter, e.g. <code>/add 3 axel brown 42</code> or <code>/sell polo black 41</code>. Click <b>i</b> for every command.`;
  const open = cmdOpen();
  return `<section class="adm-cmd${open ? "" : " closed"}" aria-label="Stock commands">
    <button type="button" class="adm-cmd-top adm-cmd-toggle" aria-expanded="${open}" aria-controls="cmd-body">
      <b># stock</b><small>Changes save to ${esc(SHEET_TAB)} straight away · <kbd>/</kbd> to focus · <kbd>↑</kbd> last command</small>
      <span class="adm-cmd-chev" aria-hidden="true"></span><span class="sr">${open ? "Hide" : "Show"} stock commands</span>
    </button>
    <div class="adm-cmd-body" id="cmd-body"${open ? "" : " hidden"}>
    <ol class="adm-cmd-log" role="log" aria-live="polite">${cmdLog.length ? cmdLog.map(cmdMsgHtml).join("") : `<li class="bot info"><span class="who">Stock bot</span><div class="body">${intro}</div></li>`}</ol>
    <form class="adm-cmd-bar" autocomplete="off">
      <ul class="adm-cmd-sug" role="listbox" id="cmd-sug" hidden></ul>
      <span class="slash" aria-hidden="true">/</span>
      <input type="text" name="cmd" spellcheck="false" placeholder="add 3 axel brown 42" aria-label="Stock command" aria-autocomplete="list" aria-controls="cmd-sug" maxlength="300">
      <button type="button" class="adm-cmd-i" data-a="help" aria-label="Command help" title="Commands">i</button>
      <button type="submit" class="adm-cmd-go" aria-label="Run command">Send</button>
    </form>
    <p class="adm-cmd-preview" aria-live="polite"></p>
    </div>
    <dialog class="adm-dialog adm-cmd-help" data-o="cmdhelp"></dialog>
  </section>`;
}
const SHEET_TAB = "Master Inventory";

function wireCmdConsole(main, { applyRows, pending, categories }) {
  const box = main.querySelector(".adm-cmd"), log = box.querySelector(".adm-cmd-log"), form = box.querySelector("form"), input = form.cmd;
  const list = box.querySelector(".adm-cmd-sug"), preview = box.querySelector(".adm-cmd-preview"), help = box.querySelector('[data-o="cmdhelp"]');
  const rows = () => inventoryRows.map((r) => ({ ...r, category: r.sheetCategory }));
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  box.querySelector(".adm-cmd-toggle").addEventListener("click", () => {
    const open = box.classList.contains("closed"); setCmdOpen(open); if (open) { input.focus(); scroll(); }
  });
  const say = (who, html, kind = "") => {
    if (!cmdLog.length) log.innerHTML = "";
    const m = { who, html, kind }; cmdLog.push(m); if (cmdLog.length > 80) cmdLog.shift();
    log.insertAdjacentHTML("beforeend", cmdMsgHtml(m)); scroll();
  };
  const bot = (html, kind) => say("bot", html, kind);
  scroll();

  const stockLine = (r) => `<b>${esc(r.model)} / ${esc(r.colourway)}</b> <span class="sizes">${
    (Object.values(r.sizes).some((n) => n > 0) || !r.bulk) ? CMD_SIZES.filter((s) => made(r, s) || r.sizes[s]).map((s) => `<i class="${r.sizes[s] ? "" : "z"}">${s}<b>${r.sizes[s] || 0}</b></i>`).join("") : `<i>Bulk<b>${r.bulk}</b></i>`
  }</span> <small>${r.retail ? "A$" + r.retail : ""}</small>`;
  const resultHtml = (res) => `<ul>${res.changes.map((c) => `<li>${esc(c.label)}: ${c.before} → <b>${c.after}</b></li>`).join("")}${res.rate ? `<li>${esc(res.rate.label)} rate: A$${res.rate.before} → <b>A$${res.rate.after}</b></li>` : ""}</ul>`;

  // ---- help (the i button) ----
  const openHelp = () => {
    help.innerHTML = `<div class="adm-cmd-help-head"><h2>Stock commands</h2><button type="button" class="adm-x" data-x="close" aria-label="Close">×</button></div>
      <p>Start with <code>/</code> (or <code>,</code> <code>!</code> or nothing). Shoe and colour can be short (<code>pat blk</code> for Patent Black). Qty comes first and counts per size. Every change is saved to the sheet and the Activity log.</p>
      <dl>${COMMANDS.map((c) => `<div><dt><code>/${esc(c.syntax)}</code>${c.aliases.some((a) => a.length > 1) ? `<small>also ${c.aliases.filter((a) => a.length > 1).map((a) => "/" + esc(a)).join(", ")}</small>` : ""}</dt>
        <dd>${esc(c.about)}<span class="ex">${c.examples.map((e) => `<button type="button" data-ex="${esc("/" + e)}">/${esc(e)}</button>`).join("")}</span></dd></div>`).join("")}</dl>
      <h3>Sizes</h3><p><code>42</code> one size · <code>40 41 42</code> each gets the qty · <code>40x2 41x3</code> different qty per size · <code>all</code> every size · <code>bulk</code> for shoes not tracked by size.</p>
      <h3>Rate</h3><p><code>@75</code> on add, or <code>/rate 75 …</code>, sets <b>Retail (AUD)</b> in Master Inventory (it drives Stock Value). The price customers pay on the website is changed in Products.</p>
      <h3>Keys</h3><p><kbd>/</kbd> jump to the command box · <kbd>Tab</kbd> or <kbd>Enter</kbd> pick a suggestion · <kbd>↑</kbd> <kbd>↓</kbd> earlier commands · <kbd>Esc</kbd> close suggestions.</p>`;
    help.showModal();
    help.querySelector('[data-x="close"]').onclick = () => help.close();
    help.querySelectorAll("[data-ex]").forEach((b) => { b.onclick = () => { help.close(); input.value = b.dataset.ex.replace(/ (\d+ )?$/, " "); input.focus(); update(); }; });
  };
  box.querySelector('[data-a="help"]').addEventListener("click", openHelp);

  // ---- suggestions + live preview ----
  let sug = [], active = -1, histAt = cmdHistory.length;
  const draw = () => {
    list.hidden = !sug.length;
    list.innerHTML = sug.map((s, i) => `<li role="option" id="cmd-o${i}" aria-selected="${i === active}" data-i="${i}"><b>${esc(s.title)}</b><span>${esc(s.hint)}</span></li>`).join("");
    input.setAttribute("aria-expanded", String(!!sug.length));
    if (active >= 0) input.setAttribute("aria-activedescendant", "cmd-o" + active); else input.removeAttribute("aria-activedescendant");
  };
  const update = () => {
    const v = input.value;
    sug = v.trim() ? suggest(v, rows()) : []; active = sug.length && !/\s$/.test(v) ? 0 : -1;
    if (sug.length === 1 && sug[0].insert.trim() === v.trim()) sug = [];
    draw();
    const p = v.trim().length > 3 ? parseCommand(v, rows(), { categories }) : null;
    preview.className = "adm-cmd-preview" + (p?.error ? " err" : "");
    preview.textContent = !p ? "" : p.error ? p.error + (p.choices ? " " + p.choices.join(" · ") : "")
      : ["add", "remove", "set", "rate", "new"].includes(p.cmd) ? "Enter to save: " + describe(p) : "";
  };
  const pick = (i) => { if (!sug[i]) return; input.value = sug[i].insert; update(); input.focus(); };
  input.addEventListener("input", () => { histAt = cmdHistory.length; update(); });
  list.addEventListener("mousedown", (e) => { const li = e.target.closest("[data-i]"); if (li) { e.preventDefault(); pick(+li.dataset.i); } });
  input.addEventListener("blur", () => setTimeout(() => { sug = []; draw(); }, 120));
  input.addEventListener("keydown", (e) => {
    if (sug.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); active = (active + (e.key === "ArrowDown" ? 1 : -1) + sug.length) % sug.length; draw(); return; }
    if (sug.length && active >= 0 && (e.key === "Tab" || e.key === "Enter")) { e.preventDefault(); pick(active); return; }
    if (e.key === "Escape") { sug = []; draw(); return; }
    if (!sug.length && (e.key === "ArrowUp" || e.key === "ArrowDown") && cmdHistory.length) {
      e.preventDefault(); histAt = Math.max(0, Math.min(cmdHistory.length, histAt + (e.key === "ArrowUp" ? -1 : 1)));
      input.value = cmdHistory[histAt] || ""; update(); sug = []; draw();
    }
  });
  if (!slashKeyWired) {
    slashKeyWired = true;
    document.addEventListener("keydown", (e) => {
      if (e.key !== "/" || view !== "inventory" || e.ctrlKey || e.metaKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.querySelector("dialog[open]")) return;
      const i = document.querySelector(".adm-cmd input"); if (i) { e.preventDefault(); setCmdOpen(true); i.focus(); i.value = "/"; i.dispatchEvent(new Event("input")); }
    });
  }

  // ---- run ----
  let busy = false;
  const send = async (body) => api("stock-cmd", body);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = input.value.trim(); if (!text || busy) return;
    cmdHistory.push(text); if (cmdHistory.length > 50) cmdHistory.shift(); histAt = cmdHistory.length;
    try { localStorage.setItem("yolo-cmd-history", JSON.stringify(cmdHistory)); } catch {}
    say("you", `<code>${esc(text)}</code>`);
    input.value = ""; update();
    const p = parseCommand(text, rows(), { categories });
    if (p.error) { bot(esc(p.error) + (p.choices ? `<ul class="choices">${p.choices.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""), "err"); return; }
    if (p.cmd === "help") { bot("Opened the command list.", "info"); openHelp(); return; }
    if (p.cmd === "check") { bot(`<ul class="stock">${p.rows.slice(0, 12).map((r) => `<li>${stockLine(r)}</li>`).join("")}</ul>${p.rows.length > 12 ? `<small>and ${p.rows.length - 12} more, be more specific</small>` : ""}`, "info"); return; }
    if (p.cmd === "low") {
      const lowRows = inventoryRows.filter((r) => r.total === 0 || (r.sized && SIZES.some((s) => made(r, s) && !r.sizes[s])));
      bot(lowRows.length ? `${lowRows.length} colourway${lowRows.length === 1 ? "" : "s"} sold out or missing sizes:<ul class="stock">${lowRows.slice(0, 30).map((r) => `<li>${stockLine(r)}</li>`).join("")}</ul>` : "Every colourway has every size in stock.", "info");
      return;
    }
    busy = true; form.classList.add("busy");
    try {
      if (p.cmd === "undo") {
        if (!lastUndo) { bot("Nothing to undo yet. Undo works on your last add, remove, set or rate.", "info"); return; }
        const r = await send(lastUndo.body); lastUndo = null;
        const dropped = applyRows(r.rows);
        bot(`Undone (${esc(lastUndoText)}).${resultHtml(r)}${dropped ? `<small>${dropped} unsaved typed change${dropped === 1 ? " was" : "s were"} cleared on those rows.</small>` : ""}`, "ok");
        toast("Undone"); return;
      }
      if (p.cmd === "new") {
        if (pending()) { bot("Save or reload your typed table changes first: adding a row moves the rows below it.", "err"); return; }
        const r = await send({ text, newRow: p.newRow });
        bot(`Added <b>${esc(r.added.model)} / ${esc(r.added.colourway)}</b> to row ${r.added.rowNumber} of the sheet (${esc(r.added.category || "no category")}).
          <small>To sell it online, link it to a product in Products. Undo isn't available for new rows: delete the row in the sheet if it was a mistake.</small>`, "ok");
        lastUndo = null; toast("Row added"); go("inventory"); return;
      }
      const ref = { rowNumber: p.row.rowNumber, model: p.row.model, colourway: p.row.colourway };
      const r = await send({ text, ops: (p.ops || []).map((o) => ({ ...ref, ...o })), rate: p.rate ? { ...ref, value: p.rate } : null });
      const dropped = applyRows(r.rows);
      bot(`Saved.${resultHtml(r)}<small>${dropped ? `${dropped} unsaved typed change${dropped === 1 ? " was" : "s were"} cleared on this row. ` : ""}Type <code>/undo</code> to reverse.</small>`, "ok");
      lastUndoText = text;
      lastUndo = { body: { text: "undo: " + text,
        ops: r.changes.filter((c) => c.after !== c.before).map((c) => ({ rowNumber: c.rowNumber, model: c.model, colourway: c.colourway, size: c.size, mode: "add", value: c.before - c.after })),
        rate: r.rate && r.rate.before !== r.rate.after && r.rate.before > 0 ? { rowNumber: r.rate.rowNumber, model: r.rate.model, colourway: r.rate.colourway, value: r.rate.before } : null } };
      if (!lastUndo.body.ops.length && !lastUndo.body.rate) lastUndo = null;
    } catch (err) {
      if (err.message !== "signed out") bot(esc(err.message), "err");
    } finally { busy = false; form.classList.remove("busy"); }
  });
}
let lastUndoText = "";

let productList = [];
async function products(main) {
  productList = (await api("products")).products;
  const render = (q = "") => {
    const list = productList.filter((p) => (p.name + " " + p.category).toLowerCase().includes(q));
    main.querySelector('[data-o="grid"]').innerHTML = list.map((p) => `
      <button type="button" class="adm-prod${p.hidden ? " hidden" : ""}" data-slug="${esc(p.slug)}">
        <span class="img"><img src="${esc(p.cutout || p.images?.[0] || "")}" alt="" loading="lazy"></span>
        <b>${esc(p.name)}</b><small>${esc(CATS[p.category] || p.category)} · ${p.colourways?.length || 1} colour${p.colourways?.length === 1 ? "" : "s"}</small>
        <span class="price">${p.sale ? `${aud(p.sale)} <s>${aud(p.price)}</s>` : aud(p.price)}</span>${p.hidden ? `<span class="tag">Hidden</span>` : ""}
      </button>`).join("");
    main.querySelectorAll("[data-slug]").forEach((b) => b.addEventListener("click", () => editProduct(main, productList.find((p) => p.slug === b.dataset.slug))));
  };
  main.innerHTML = head("Products", `${productList.filter((p) => !p.hidden).length} in the shop · edits are live within a minute`,
    `<input class="adm-search" type="search" placeholder="Search products…" aria-label="Search products"><button class="adm-btn primary" type="button" data-a="new">Add product</button>`) +
    `<section class="adm-prods" data-o="grid"></section>`;
  main.querySelector(".adm-search").addEventListener("input", (e) => render(e.target.value.toLowerCase()));
  main.querySelector('[data-a="new"]').addEventListener("click", () => editProduct(main, null));
  render();
}

async function editProduct(main, p) {
  if (!inventoryRows.length) inventoryRows = (await api("inventory")).rows;
  const isNew = !p;
  p = p ? JSON.parse(JSON.stringify(p)) : { name: "", category: "loafers", price: "", sale: null, description: "", images: [], colourways: [{ name: "", hex: "#1e1e20", base: "", sheet: null }] };
  const stockOpts = (ref) => `<option value="">— choose a Master Inventory row —</option>` + inventoryRows.map((r) => {
    const v = `${r.model}|||${r.colourway}`; const sel = ref && ref.model?.toLowerCase() === r.model.toLowerCase() && ref.colourway?.toLowerCase() === r.colourway.toLowerCase();
    return `<option value="${esc(v)}"${sel ? " selected" : ""}>${esc(r.model)} / ${esc(r.colourway)}</option>`;
  }).join("");
  const cwRow = (c, i) => `<tr data-i="${i}"><td><input data-f="name" value="${esc(c.name)}" placeholder="e.g. Black" aria-label="Colour name"></td>
    <td><input data-f="hex" type="color" value="${esc(c.hex || "#1e1e20")}" aria-label="Swatch colour"></td>
    <td><input data-f="base" value="${esc(c.base || "")}" placeholder="Black" aria-label="Filter colour"></td>
    <td><select data-f="sheet" aria-label="Stock row">${stockOpts(c.sheet)}</select></td>
    <td class="cw-photo">${c.photo ? `<img src="${esc(c.photo)}" alt="">` : ""}<input data-f="photo" value="${esc(c.photo || "")}" placeholder="https://… (optional)" aria-label="Photo of this colour"></td>
    <td><button type="button" class="adm-x" data-del="${i}" aria-label="Remove colour">×</button></td></tr>`;
  main.innerHTML = head(isNew ? "Add product" : esc(p.name), isNew ? "Fill in the details, link each colour to its stock row, then save." : `/product?m=${esc(p.slug)}`,
    `<button class="adm-btn" type="button" data-a="back">Back to products</button>`) + `
    <form class="adm-form" novalidate>
      <section class="adm-card">
        <h2>Details</h2>
        <div class="adm-grid2">
          <label>Name<input name="name" value="${esc(p.name)}" required maxlength="120"></label>
          <label>Category<select name="category">${Object.entries(CATS).map(([k, l]) => `<option value="${k}"${p.category === k ? " selected" : ""}>${l}</option>`).join("")}</select></label>
          <label>Price (AUD, incl. GST)<input name="price" type="number" min="1" step="0.01" value="${esc(p.price)}" required></label>
          <label>Sale price (AUD) <small>leave empty for no sale</small><input name="sale" type="number" min="1" step="0.01" value="${esc(p.sale ?? "")}"></label>
        </div>
        <label>Description<textarea name="description" rows="5" maxlength="4000">${esc(p.description)}</textarea></label>
        <label class="adm-check"><input type="checkbox" name="hidden"${p.hidden ? " checked" : ""}> Hide from the shop (keeps it here so you can bring it back)</label>
      </section>
      <section class="adm-card">
        <h2>Photos</h2>
        <p class="adm-help">One link per line, first one is the main photo. Use https:// links (for example from theyolobrand.com).${p.cutout ? " The cut-out photo the site already uses stays as the main image." : ""}</p>
        <textarea name="images" rows="4">${esc((p.images || []).join("\n"))}</textarea>
        <div class="adm-thumbs" data-o="thumbs"></div>
      </section>
      <section class="adm-card">
        <h2>Colours &amp; stock</h2>
        <p class="adm-help">Each colour sells the stock in one Master Inventory row. A row has to exist in the sheet before you can link it. Paste a photo link for a colour and the product page switches to it when a customer picks that colour.</p>
        <div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Colour name</th><th>Swatch</th><th>Filter colour</th><th>Stock row</th><th>Photo of this colour</th><th></th></tr></thead><tbody data-o="cw">${p.colourways.map(cwRow).join("")}</tbody></table></div>
        <button class="adm-btn" type="button" data-a="addcw">Add colour</button>
      </section>
      <p class="adm-err" role="alert" data-o="err"></p>
      <div class="adm-row sticky"><button class="adm-btn" type="button" data-a="back2">Cancel</button><button class="adm-btn primary" type="submit">${isNew ? "Add product" : "Save changes"}</button></div>
    </form>`;
  const form = main.querySelector("form"), cw = main.querySelector('[data-o="cw"]');
  const thumbs = () => { main.querySelector('[data-o="thumbs"]').innerHTML = form.images.value.split(/\n/).map((u) => u.trim()).filter((u) => /^https:\/\/|^\/assets\//.test(u)).map((u) => `<img src="${esc(u)}" alt="" loading="lazy">`).join(""); };
  form.images.addEventListener("input", thumbs); thumbs();
  const wireDel = () => cw.querySelectorAll("[data-del]").forEach((b) => { b.onclick = () => { b.closest("tr").remove(); }; });
  wireDel();
  main.querySelector('[data-a="addcw"]').addEventListener("click", () => { cw.insertAdjacentHTML("beforeend", cwRow({ name: "", hex: "#1e1e20", base: "", sheet: null }, cw.children.length)); wireDel(); });
  main.querySelectorAll('[data-a^="back"]').forEach((b) => b.addEventListener("click", () => go("products")));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = main.querySelector('[data-o="err"]'); err.textContent = "";
    const old = p.colourways || [];
    const colourways = [...cw.querySelectorAll("tr")].map((tr) => {
      const g = (f) => tr.querySelector(`[data-f="${f}"]`).value.trim();
      const [model, colourway] = g("sheet").split("|||");
      const prev = old.find((c) => c.name === g("name")) || {};
      return { ...prev, name: g("name"), hex: g("hex"), base: g("base") || g("name"), sheet: model ? { model, colourway } : null, photo: g("photo") || null };
    }).filter((c) => c.name);
    if (colourways.some((c) => !c.sheet)) { err.textContent = "Choose a stock row for every colour."; return; }
    const product = { ...p, name: form.name.value, category: form.category.value, price: form.price.value, sale: form.sale.value || null,
      description: form.description.value, images: form.images.value.split(/\n/).map((u) => u.trim()).filter(Boolean), colourways };
    if (!colourways.length && p.sheetRow) product.colourways = [];
    const btn = form.querySelector('[type="submit"]'); btn.disabled = true;
    try {
      const r = await api("product", { product, hidden: form.hidden.checked, isNew });
      toast(isNew ? `${r.product.name} added.` : `${r.product.name} saved. Live in the shop within a minute.`);
      go("products");
    } catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
}

// ---------------- promotions: landing-page shoe + sale ----------------
// Saved to the "Website Settings" tab; the shop and checkout read it (lib/promotions.js).
async function promotions(main) {
  const { promo, saved, products } = await api("promotions");
  const shown = products.filter((p) => !p.hidden);
  const items = { ...promo.sale.items };                       // slug -> sale price (ticked shoes)
  const normal = Object.fromEntries(products.map((p) => [p.slug, p.price]));   // normal prices (editable here)
  const byPct = {};                                            // slug -> % off, for rows priced by percentage
  const money = (n) => Math.round(n);                          // whole dollars
  const offOf = (slug) => { const n = Number(items[slug]), np = Number(normal[slug]); return n > 0 && np > 0 ? Math.round((1 - n / np) * 100) : ""; };
  const fromPct = (slug, pc) => money(Number(normal[slug]) * (1 - pc / 100));
  main.innerHTML = head("Promotions", `Choose the landing-page shoe, set normal prices and run sales. Changes are live in the shop within a minute.${saved ? "" : " (Showing the built-in defaults; nothing saved here yet.)"}`) + `
    <form class="adm-form" novalidate>
      <section class="adm-card">
        <h2>Landing page <small>the big shoe at the top of the home page</small></h2>
        <div class="adm-grid3">
          <label>Shoe<select name="heroSlug">${shown.map((p) => `<option value="${esc(p.slug)}"${p.slug === promo.hero.slug ? " selected" : ""}>${esc(p.name)}</option>`).join("")}</select></label>
          <label>Number <small>e.g. No.1, leave empty for none</small><input name="heroNumber" maxlength="8" value="${esc(promo.hero.number)}" placeholder="No.1"></label>
          <label>Words <small>e.g. Best seller, New in</small><input name="heroLabel" maxlength="28" value="${esc(promo.hero.label)}" placeholder="Best seller"></label>
        </div>
        <div class="adm-hero-prev" aria-label="Preview"><p data-o="hp-eyebrow"></p><strong data-o="hp-name"></strong></div>
      </section>
      <section class="adm-card">
        <h2>Prices &amp; sale <small>type a % off or a sale price; the other one is worked out for you</small></h2>
        <div class="adm-grid3">
          <label class="adm-check adm-switch"><input type="checkbox" name="saleOn"${promo.sale.active ? " checked" : ""}> Sale is on</label>
          <label>Sale name <small>shown on the site</small><input name="saleName" maxlength="40" value="${esc(promo.sale.name)}" placeholder="End of Year Sale"></label>
          <div class="adm-apply"><label>Set ticked shoes to<span class="adm-pair"><input name="bulk" type="number" min="1" step="1" placeholder="A$ 60" aria-label="Sale price in A$"><em>or</em><input name="bulkPct" type="number" min="1" max="90" step="1" placeholder="% off" aria-label="Percentage off"></span></label><button class="adm-btn" type="button" data-a="bulk">Apply</button></div>
        </div>
        <div class="adm-quick">
          <span>Tick a whole category:</span>
          ${Object.entries(CATS).map(([k, l]) => `<button class="adm-chip" type="button" data-cat="${k}">${l}</button>`).join("")}
          <button class="adm-chip" type="button" data-cat="none">Untick all</button>
          <input class="adm-search" type="search" placeholder="Find a shoe…" aria-label="Find a shoe" data-o="q">
        </div>
        <div class="adm-table-wrap"><table class="adm-table adm-sale">
          <thead><tr><th><span class="sr">In sale</span></th><th>Shoe</th><th>Normal price (A$)</th><th>% off</th><th>Sale price (A$)</th></tr></thead>
          <tbody data-o="rows"></tbody>
        </table></div>
        <p class="adm-help" data-o="count"></p>
      </section>
      <p class="adm-err" role="alert" data-o="err"></p>
      <div class="adm-row sticky"><button class="adm-btn" type="button" data-a="reset">Undo changes</button><button class="adm-btn primary" type="submit">Save promotions</button></div>
    </form>`;
  const form = main.querySelector("form"), tbody = main.querySelector('[data-o="rows"]');
  const heroPrev = () => {
    const p = shown.find((x) => x.slug === form.heroSlug.value);
    const n = form.heroNumber.value.trim(), l = form.heroLabel.value.trim();
    main.querySelector('[data-o="hp-eyebrow"]').innerHTML = `${n ? `<b>${esc(n)}</b>` : ""}${l ? `<span>${esc(l)}</span>` : ""}`;
    main.querySelector('[data-o="hp-name"]').textContent = (p?.name || "").replace(/\s+boot$/i, "");
  };
  ["heroSlug", "heroNumber", "heroLabel"].forEach((f) => form[f].addEventListener("input", heroPrev)); heroPrev();
  const count = () => {
    const n = Object.keys(items).length;
    main.querySelector('[data-o="count"]').textContent = `${n} shoe${n === 1 ? "" : "s"} ticked for the sale${form.saleOn.checked ? "" : " (the sale is off, so the shop shows normal prices)"}.`;
  };
  const rowHtml = (p) => {
    const on = p.slug in items, changed = normal[p.slug] !== p.price;
    return `<tr data-slug="${esc(p.slug)}" class="${on ? "on" : ""}${p.hidden ? " muted" : ""}">
      <td><input type="checkbox" data-f="on"${on ? " checked" : ""} aria-label="Put ${esc(p.name)} in the sale"></td>
      <td><span class="adm-shoe"><img src="${esc(p.image)}" alt="" loading="lazy"><span><b>${esc(p.name)}</b><small>${esc(CATS[p.category] || p.category)}${p.hidden ? " · hidden" : ""}${changed ? ` · was A$${p.price}` : ""}</small></span></span></td>
      <td><input type="number" data-f="normal" min="1" step="1" value="${esc(normal[p.slug])}" class="${changed ? "edited" : ""}" aria-label="Normal price for ${esc(p.name)}"></td>
      <td><span class="adm-pctin"><input type="number" data-f="pct" min="1" max="90" step="1" value="${on ? esc(byPct[p.slug] ?? offOf(p.slug)) : ""}" ${on ? "" : "disabled"} aria-label="Percentage off for ${esc(p.name)}"><i>%</i></span></td>
      <td><input type="number" data-f="sale" min="1" step="1" value="${on ? esc(items[p.slug]) : ""}" ${on ? "" : "disabled"} aria-label="Sale price for ${esc(p.name)}"></td></tr>`;
  };
  const render = () => {
    const q = main.querySelector('[data-o="q"]').value.toLowerCase();
    tbody.innerHTML = products.filter((p) => (p.name + " " + p.category).toLowerCase().includes(q)).map(rowHtml).join("");
    count();
  };
  // Typing a % works out the sale price; typing a sale price works out the %. Changing the normal price keeps
  // whichever one you typed last (the % if you priced the shoe by percentage).
  tbody.addEventListener("input", (e) => {
    const tr = e.target.closest("tr"), slug = tr.dataset.slug, p = products.find((x) => x.slug === slug);
    const f = e.target.dataset.f, v = e.target.value === "" ? "" : Number(e.target.value);
    const set = (field, val) => { const el = tr.querySelector(`[data-f="${field}"]`); if (el && document.activeElement !== el) el.value = val; };
    if (f === "on") {
      if (e.target.checked) {
        const pc = Number(form.bulkPct.value), n = Number(form.bulk.value);
        if (pc > 0) { byPct[slug] = pc; items[slug] = fromPct(slug, pc); } else items[slug] = n || items[slug] || "";
      } else { delete items[slug]; delete byPct[slug]; }
      tr.outerHTML = rowHtml(p); count(); return;
    }
    if (f === "normal") {
      normal[slug] = v;
      tr.querySelector('[data-f="normal"]').classList.toggle("edited", v !== p.price);
      if (slug in items) { if (byPct[slug] > 0) { items[slug] = fromPct(slug, byPct[slug]); set("sale", items[slug]); } else set("pct", offOf(slug)); }
    }
    if (f === "pct") { byPct[slug] = v; items[slug] = v > 0 ? fromPct(slug, v) : ""; set("sale", items[slug]); }
    if (f === "sale") { delete byPct[slug]; items[slug] = v; set("pct", offOf(slug)); }
  });
  main.querySelector('[data-o="q"]').addEventListener("input", render);
  main.querySelectorAll("[data-cat]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.cat === "none") Object.keys(items).forEach((k) => delete items[k]);
    else products.filter((p) => p.category === b.dataset.cat && !p.hidden).forEach((p) => {
      if (p.slug in items) return;
      const pc = Number(form.bulkPct.value);
      if (pc > 0) { byPct[p.slug] = pc; items[p.slug] = fromPct(p.slug, pc); } else items[p.slug] = Number(form.bulk.value) || "";
    });
    render();
  }));
  main.querySelector('[data-a="bulk"]').addEventListener("click", () => {
    const n = Number(form.bulk.value), pc = Number(form.bulkPct.value);
    if (pc > 0) Object.keys(items).forEach((k) => { byPct[k] = pc; items[k] = fromPct(k, pc); });
    else if (n > 0) Object.keys(items).forEach((k) => { delete byPct[k]; items[k] = n; });
    else { form.bulk.focus(); return; }
    render();
  });
  form.bulk.addEventListener("input", () => { if (form.bulk.value) form.bulkPct.value = ""; });
  form.bulkPct.addEventListener("input", () => { if (form.bulkPct.value) form.bulk.value = ""; });
  form.saleOn.addEventListener("change", count);
  main.querySelector('[data-a="reset"]').addEventListener("click", () => go("promotions"));
  render();
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = main.querySelector('[data-o="err"]'); err.textContent = "";
    const prices = Object.fromEntries(products.filter((p) => normal[p.slug] !== p.price).map((p) => [p.slug, normal[p.slug]]));
    if (Object.values(prices).some((n) => !(n > 0))) { err.textContent = "Every shoe needs a normal price."; return; }
    if (Object.keys(prices).length && !confirm(`Change the normal price of ${Object.keys(prices).length} shoe${Object.keys(prices).length === 1 ? "" : "s"}?\n\n${products.filter((p) => p.slug in prices).map((p) => `${p.name}: A$${p.price} → A$${prices[p.slug]}`).join("\n")}`)) return;
    const body = { prices, sale: { active: form.saleOn.checked, name: form.saleName.value, items },
      hero: { slug: form.heroSlug.value, number: form.heroNumber.value, label: form.heroLabel.value } };
    const btn = form.querySelector('[type="submit"]'); btn.disabled = true;
    try { await api("promotions", body); toast("Promotions saved. Live in the shop within a minute."); go("promotions"); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
}

// ---------------- promo codes (kept in Stripe; see lib/promo-codes.js) ----------------
async function codes(main) {
  const { codes: list, live } = await api("promo-codes");
  const off = (c) => (c.type === "percent" ? `${c.value}% off` : `${aud(c.value, c.value % 1 ? 2 : 0)} off`);
  const day = (t) => new Date(t * 1000).toLocaleDateString("en-AU", { timeZone: "Australia/Sydney", day: "numeric", month: "short", year: "numeric" });
  main.innerHTML = head("Promo codes", `Customers type the code in their cart or on the payment page. It comes off the shoes, not the shipping, and works on top of sale prices.${live ? "" : " <b>Stripe is in test mode.</b>"}`) + `
    <section class="adm-card"><h2>New code</h2>
      <form class="adm-form" novalidate>
        <div class="adm-grid3">
          <label>Code<input name="code" maxlength="30" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="WELCOME10" style="text-transform:uppercase"></label>
          <label>Discount type<select name="type"><option value="percent">Percentage off</option><option value="amount">Dollars off</option></select></label>
          <label><span data-o="unit">Percent off (%)</span><input name="value" type="number" min="1" step="1" placeholder="10"></label>
          <label><span>Minimum spend (A$) <small>optional</small></span><input name="minSpend" type="number" min="0" step="1" placeholder="No minimum"></label>
          <label><span>Total uses <small>optional, across all customers</small></span><input name="maxUses" type="number" min="1" step="1" placeholder="No limit"></label>
          <label><span>Last day <small>optional, ends at midnight Sydney time</small></span><input name="expires" type="date"></label>
        </div>
        <p class="adm-err" role="alert" data-o="err"></p>
        <div class="adm-row"><button class="adm-btn primary" type="submit">Create code</button></div>
      </form>
    </section>
    <section class="adm-card"><h2>Your codes</h2>
      ${list.length ? `<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Code</th><th>Discount</th><th>Min spend</th><th>Used</th><th>Last day</th><th>Status</th><th></th></tr></thead><tbody>
        ${list.map((c) => `<tr><td><b>${esc(c.code)}</b></td><td>${off(c)}</td><td>${c.minSpend ? aud(c.minSpend) : "None"}</td><td>${c.used}${c.maxUses ? ` of ${c.maxUses}` : ""}</td><td>${c.expires ? day(c.expires) : "No end"}</td><td>${c.status}</td>
          <td class="num">${["Active", "Off"].includes(c.status) ? `<button class="adm-btn sm" type="button" data-id="${esc(c.id)}" data-on="${c.status === "Off"}">${c.status === "Off" ? "Switch on" : "Switch off"}</button>` : ""}</td></tr>`).join("")}
      </tbody></table></div>` : `<p class="adm-empty">No promo codes yet.</p>`}
    </section>`;
  const form = main.querySelector("form"), err = main.querySelector('[data-o="err"]');
  form.type.addEventListener("change", () => {
    const pc = form.type.value === "percent";
    main.querySelector('[data-o="unit"]').textContent = pc ? "Percent off (%)" : "Dollars off (A$)";
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); err.textContent = "";
    if (form.type.value === "percent" && Number(form.elements.value.value) === 100 && !form.maxUses.value &&
      !confirm("This makes shoes free for anyone who has the code, with no limit on uses. Create it anyway?")) { form.maxUses.focus(); return; }
    const btn = form.querySelector('[type="submit"]'); btn.disabled = true;
    const f = Object.fromEntries(["code", "type", "value", "minSpend", "maxUses", "expires"].map((k) => [k, form.elements[k].value]));
    try { const r = await api("promo-create", f); toast(`${r.code} is ready to use.`); go("codes"); }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
  main.querySelectorAll("[data-id]").forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try { await api("promo-active", { id: b.dataset.id, active: b.dataset.on === "true" }); go("codes"); }
    catch (x) { toast(x.message); b.disabled = false; }
  }));
}

async function customers(main) {
  const [{ customers: list }, { orders: ords }] = await Promise.all([api("customers"), api("orders")]);
  const count = (e) => ords.filter((o) => o.email.toLowerCase() === e).length;
  const spent = (e) => ords.filter((o) => o.email.toLowerCase() === e).reduce((s, o) => s + o.total, 0);
  main.innerHTML = head("Customers", `${list.length} accounts · guests who never made an account only appear in Orders`) + `
    <section class="adm-card">${list.length ? `<div class="adm-table-wrap"><table class="adm-table"><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th>Signs in with</th><th>Joined</th><th class="num">Orders</th><th class="num">Spent</th><th></th></tr></thead><tbody>
      ${list.map((c) => `<tr><td><b>${esc(c.name || "—")}</b></td><td>${esc(c.email)}</td><td>${esc(c.phone || "—")}</td><td>${esc(c.signIn)}</td><td>${esc(String(c.joined).split(",")[0])}</td><td class="num">${count(c.email)}</td><td class="num">${aud(spent(c.email), 2)}</td><td><button class="adm-btn" type="button" data-reset="${esc(c.email)}">Reset password</button></td></tr>`).join("")}
    </tbody></table></div>` : `<p class="adm-empty">No customer accounts yet.</p>`}</section>
    <dialog class="adm-dialog" data-o="dlg"></dialog>`;
  main.querySelectorAll("[data-reset]").forEach((b) => b.addEventListener("click", () => {
    const dlg = main.querySelector('[data-o="dlg"]'), email = b.dataset.reset;
    dlg.innerHTML = `<h2>Reset this password?</h2><p>${esc(email)} gets a temporary password. Pass it on privately (not in a group chat) and ask them to change it under Your details.</p>
      <div class="adm-row"><button class="adm-btn" type="button" data-x="cancel">Cancel</button><button class="adm-btn primary" type="button" data-x="ok">Reset</button></div>`;
    dlg.showModal();
    dlg.querySelector('[data-x="cancel"]').onclick = () => dlg.close();
    dlg.querySelector('[data-x="ok"]').onclick = async (e) => {
      e.target.disabled = true;
      try { const r = await api("customer-reset", { email }); dlg.innerHTML = `<h2>Temporary password</h2><p>For ${esc(email)}. It's shown once:</p><p class="adm-temp">${esc(r.temp)}</p><div class="adm-row"><button class="adm-btn primary" type="button" data-x="close">Done</button></div>`; dlg.querySelector('[data-x="close"]').onclick = () => dlg.close(); }
      catch (x) { dlg.querySelector("p").textContent = x.message; e.target.disabled = false; }
    };
  }));
}

async function log(main) {
  const { log: list } = await api("log");
  main.innerHTML = head("Activity", "Every admin sign-in, stock change and product edit, newest first (also in the Admin Log tab)") + `
    <section class="adm-card">${list.length ? `<ul class="adm-log">${list.map((l) => `<li><time>${esc(l.time)}</time><b>${esc(l.action)}</b><span>${esc(l.admin)}</span><p>${esc(l.details)}</p></li>`).join("")}</ul>` : `<p class="adm-empty">Nothing yet.</p>`}</section>`;
}

// ---------------- boot ----------------
(async () => {
  try { cfg = await api("config"); } catch { cfg = {}; }
  try { me = (await api("me")).admin; } catch { me = null; }
  me ? shell() : signInScreen();
})();
