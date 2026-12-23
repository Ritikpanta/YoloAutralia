/* YOLO Australia — site behaviour (ES module, no build step, no dependencies).
   Loaded after /lib/catalog.js and /lib/shop-config.js, which set window.YOLO_PRODUCTS / YOLO_SHOP. */
import { searchProducts, colourInQuery } from "/lib/search.js?v=2";
const CFG = window.YOLO_CONFIG || {};
await (window.YOLO_CATALOG_READY || null);           // admin edits (see lib/live-catalog.js)
const PRODUCTS = window.YOLO_PRODUCTS || [];
const SHOP = window.YOLO_SHOP || { shipping: { flatRate: 0, freeOver: 0 }, maxQtyPerLine: 5, maxCartLines: 20 };
const LOW = SHOP.lowStockAt ?? 5;   // "Only N left" at or below this many pairs
const shippingFor = window.YOLO_SHIPPING_FOR || (() => 0);

const CATEGORIES = {
  loafers: { label: "Loafers", blurb: "Penny, horsebit and monk-strap loafers." },
  formals: { label: "Formals", blurb: "Oxfords and derbies for the office and big days." },
  sneakers: { label: "Sneakers", blurb: "Everyday and dress sneakers." },
  boots: { label: "Boots", blurb: "Chelsea, zip-up and work boots." }
};
// Women's and unisex shoes have their own section instead of sitting under a category (product.section)
const SECTIONS = {
  women: { label: "Women", blurb: "Women's sneakers in EU 35 to 39." },
  unisex: { label: "Unisex", blurb: "One style for everyone, in EU 35 to 43." }
};
const GROUPS = { ...CATEGORIES, ...SECTIONS };
const groupOf = (p) => (SECTIONS[p.section] ? p.section : p.category);
const sizesFor = window.YOLO_SIZES_FOR || (() => [39, 40, 41, 42, 43]);
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const canHover = window.matchMedia("(hover: hover)").matches;
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const aud = (n) => "A$" + (Number(n) % 1 ? Number(n).toFixed(2) : Number(n).toFixed(0));
const bySlug = (s) => PRODUCTS.find((p) => p.slug === s);
const mainImg = (p) => p.cutout || p.images[0];
const isCut = (src) => /^\/assets\/img\/products\//.test(src || "");
const imgClass = (src) => (isCut(src) ? "cut" : "photo");
const gallery = (p) => (p.cutout ? [p.cutout, ...p.images.slice(1)] : p.images.slice());
// Photo of one colour (colourway.photo) or "preferred colour" variant (product.variantPhotos). null = no photo yet.
const colourPhoto = (p, c) => (c && c.photo) || null;
// Studio photos (not our cut-outs) go through /api/photo, which trims the empty space and evens out the
// background so they sit like the cut-outs. Our own /assets files are used as they are.
const view = (src, w = 1200) => (!src || /^\/assets\//.test(src) || !/^https:\/\/(cdn2\.blanxer\.com|(www\.)?theyolobrand\.com)\//.test(src) ? src : `/api/photo?w=${w}&u=${encodeURIComponent(src)}`);
const variantPhoto = (p, v) => (v && p.variantPhotos && p.variantPhotos[v]) || null;
const preload = (src) => new Promise((ok) => { const im = new Image(); im.onload = im.onerror = () => ok(im); im.src = src; });

/* ---------- Pricing & offer ---------- */
const offer = CFG.offer || {};
const priceNow = window.YOLO_PRICE_OF || ((p) => p.price); // same rule the checkout server uses
const onSale = (p) => priceNow(p) < p.price;
const priceHTML = (p) => (onSale(p) ? `<span class="now">${aud(priceNow(p))}</span><s>${aud(p.price)}</s>` : aud(p.price));
// Store-wide sale (lib/shop-config.js -> saleEvent). Only "on" while at least one product is actually cheaper.
// Promotions come from Admin → Promotions via /api/catalog (window.YOLO_PROMO); shop-config/config.js are the
// fallback while the live catalogue loads.
const PROMO = window.YOLO_PROMO || null;
const SALE = PROMO ? (PROMO.sale?.active ? PROMO.sale : null) : (SHOP.saleEvent?.active ? SHOP.saleEvent : null);
const HERO = { slug: offer.slug, number: "No.1", label: "Best seller", ...(PROMO?.hero || {}) };
const saleList = () => PRODUCTS.filter(onSale);
// "Loafers, formals and sneakers", or "Selected loafers" when only part of a category is in the sale
function saleScope(except) {
  const list = saleList().filter((p) => p.slug !== except);
  const parts = Object.entries(CATEGORIES).filter(([k]) => list.some((p) => p.category === k)).map(([k, c]) => {
    const all = PRODUCTS.filter((p) => p.category === k);
    return all.every((p) => list.includes(p)) ? c.label.toLowerCase() : `selected ${c.label.toLowerCase()}`;
  });
  const text = new Intl.ListFormat("en-AU", { type: "conjunction" }).format(parts);
  return text.charAt(0).toUpperCase() + text.slice(1);
}
// Genuine before/after range for the sale products, e.g. { from: 60, wasLow: 80, wasHigh: 90 }
function saleRange(except) {
  const list = saleList().filter((p) => p.slug !== except); if (!list.length) return null;
  const was = list.map((p) => p.price), now = list.map(priceNow);
  return { from: Math.min(...now), same: Math.min(...now) === Math.max(...now), wasLow: Math.min(...was), wasHigh: Math.max(...was) };
}
const wasText = (r) => (r.wasLow === r.wasHigh ? aud(r.wasHigh) : `${aud(r.wasLow)}–${aud(r.wasHigh)}`);
const pctOff = (p) => Math.floor((1 - priceNow(p) / p.price) * 100);
// Headline discount worked out from the real prices, so it always matches what checkout charges:
// "30% off" when every sale shoe is 30% off, otherwise "Up to N% off" (N = the biggest real saving).
function saleOff() {
  const pcts = saleList().map(pctOff); if (!pcts.length) return null;
  const max = Math.max(...pcts);
  return { max, upTo: Math.min(...pcts) !== max, text: `${Math.min(...pcts) !== max ? "Up to " : ""}${max}% off` };
}

/* =========================================================
   Cart (stored in this browser; checkout re-prices on the server)
   ========================================================= */
const CART_KEY = "yolo-cart-v1";
const Cart = {
  items: [],
  load() { try { this.items = JSON.parse(localStorage.getItem(CART_KEY) || "[]").filter((i) => bySlug(i.slug)); } catch { this.items = []; } },
  save() { try { localStorage.setItem(CART_KEY, JSON.stringify(this.items)); } catch {} renderCart(); },
  count() { return this.items.reduce((n, i) => n + i.qty, 0); },
  add(item) {
    const same = this.items.find((i) => i.slug === item.slug && i.colour === item.colour && i.size === item.size && (i.note || "") === (item.note || ""));
    if (same) same.qty = Math.min(SHOP.maxQtyPerLine, same.qty + item.qty);
    else if (this.items.length < SHOP.maxCartLines) this.items.push(item);
    this.save();
  },
  setQty(idx, qty) { if (qty <= 0) this.items.splice(idx, 1); else this.items[idx].qty = Math.min(SHOP.maxQtyPerLine, qty); this.save(); },
  clear() { this.items = []; this.save(); },
  lines() {
    return this.items.map((i) => {
      const p = bySlug(i.slug); const c = p.colourways.find((x) => x.slug === i.colour);
      return { ...i, p, colourName: c ? c.name : i.note || "", img: colourPhoto(p, c) || variantPhoto(p, i.note) || mainImg(p), amount: priceNow(p) * i.qty };
    });
  }
};

// Promo code typed in the cart. The server checks it here and again at checkout; this only shows the saving.
const PROMO_KEY = "yolo-promo-v1";
const Promo = {
  now: null,
  load() { try { this.now = JSON.parse(localStorage.getItem(PROMO_KEY) || "null"); } catch { this.now = null; } },
  set(p) { this.now = p; try { if (p) localStorage.setItem(PROMO_KEY, JSON.stringify(p)); else localStorage.removeItem(PROMO_KEY); } catch {} renderCart(); },
  short(subtotal) { return this.now && subtotal < (this.now.minSpend || 0); },     // cart has dropped under the minimum spend
  off(subtotal) { return !this.now || this.short(subtotal) ? 0 : Math.round(Math.min(subtotal, this.now.type === "percent" ? subtotal * this.now.value / 100 : this.now.value) * 100) / 100; }
};
async function applyPromo(e) {
  e.preventDefault();
  const input = $("#promo-input"), btn = $("#promo-apply"), err = $("#promo-error"), code = input.value.trim();
  if (!code) { input.focus(); return; }
  btn.disabled = true; err.textContent = "";
  try {
    const res = await fetch("/api/promo", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code, items: Cart.items }) });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.code) { input.value = ""; Promo.set(d); $("#promo-remove").focus(); } else err.textContent = d.error || "We couldn't check that code. Please try again.";
  } catch { err.textContent = "Couldn't check that code. Check your connection and try again."; }
  btn.disabled = false;
}

function openCart(open = true) {
  $("#cart-drawer")?.classList.toggle("open", open);
  $("#cart-overlay")?.classList.toggle("open", open);
  $("#cart-drawer")?.setAttribute("aria-hidden", String(!open));
  if (open) setTimeout(() => $("#cart-close")?.focus(), 50);
}

function renderCart() {
  const count = Cart.count();
  $$(".cart-btn .count").forEach((el) => { el.textContent = count; });
  const list = $("#cart-items"), foot = $("#cart-foot");
  if (!list) return;
  const lines = Cart.lines();
  if (!lines.length) {
    list.innerHTML = `<div class="cart-empty"><p>Your cart is empty.</p><a class="btn" href="/shop">Shop the range</a></div>`;
    foot.hidden = true; return;
  }
  foot.hidden = false;
  list.innerHTML = lines.map((l, i) => `
    <div class="cart-line">
      <a class="thumb" href="/product?m=${encodeURIComponent(l.slug)}"><img class="${imgClass(l.img)}" src="${esc(view(l.img, 160))}" alt=""></a>
      <div>
        <h3>${esc(l.p.name)}</h3>
        <div class="meta">${[l.colourName, "EU " + l.size].filter(Boolean).map(esc).join(" · ")}</div>
        <div class="qty" role="group" aria-label="Quantity for ${esc(l.p.name)}">
          <button type="button" data-i="${i}" data-d="-1" aria-label="One less">−</button><span>${l.qty}</span><button type="button" data-i="${i}" data-d="1" aria-label="One more" ${l.qty >= SHOP.maxQtyPerLine ? "disabled" : ""}>+</button>
        </div>
      </div>
      <div style="text-align:right"><div class="price">${aud(l.amount)}</div><button type="button" class="remove" data-rm="${i}">Remove</button></div>
    </div>`).join("");
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const ship = shippingFor(subtotal);
  const toFree = Math.max(0, SHOP.shipping.freeOver - subtotal);
  $("#cart-subtotal").textContent = aud(subtotal);
  $("#cart-shipping").textContent = ship ? aud(ship) : "Free";
  const off = Promo.off(subtotal);
  $("#promo-form").hidden = Boolean(Promo.now);
  $("#promo-row").hidden = !Promo.now;
  if (Promo.now) { $("#promo-code").textContent = Promo.now.code; $("#promo-off").textContent = off ? `−${aud(off)}` : aud(0); $("#promo-error").textContent = ""; }
  $("#promo-short").hidden = !Promo.short(subtotal);
  if (Promo.short(subtotal)) $("#promo-short").textContent = `Add ${aud(Promo.now.minSpend - subtotal)} more to use ${Promo.now.code}.`;
  $("#cart-total").textContent = aud(subtotal - off + ship);
  $("#cart-ship-note").textContent = toFree > 0 ? `Add ${aud(toFree)} more for free shipping.` : "You've got free shipping.";
  $("#cart-meter").style.width = `${Math.min(100, (subtotal / SHOP.shipping.freeOver) * 100)}%`;
  $("#cart-error").textContent = "";
}

function mountCart() {
  document.body.insertAdjacentHTML("beforeend", `
    <div class="cart-overlay" id="cart-overlay"></div>
    <aside class="cart-drawer" id="cart-drawer" aria-label="Shopping cart" aria-hidden="true">
      <div class="cart-head"><h2>Your cart</h2><button class="icon-btn" id="cart-close" type="button" aria-label="Close cart">×</button></div>
      <div class="cart-items" id="cart-items"></div>
      <div class="cart-foot" id="cart-foot">
        <div class="ship-meter" aria-hidden="true"><i id="cart-meter"></i></div>
        <p class="cart-note" id="cart-ship-note"></p>
        <div class="cart-row"><span>Subtotal</span><span id="cart-subtotal"></span></div>
        <div class="cart-row" id="promo-row" hidden><span>Promo <b id="promo-code"></b> <button class="remove" id="promo-remove" type="button" aria-label="Remove promo code">Remove</button></span><span id="promo-off"></span></div>
        <p class="cart-note" id="promo-short" hidden></p>
        <div class="cart-row"><span>Shipping</span><span id="cart-shipping"></span></div>
        <div class="cart-row total"><span>Total</span><span id="cart-total"></span></div>
        <form class="promo-form" id="promo-form">
          <label class="sr-only" for="promo-input">Promo code</label>
          <input id="promo-input" type="text" placeholder="Promo code" maxlength="30" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-describedby="promo-error">
          <button id="promo-apply" type="submit">Apply</button>
        </form>
        <p class="cart-error" id="promo-error" role="alert"></p>
        <p class="cart-note">Prices in AUD, including GST.</p>
        <p class="cart-error" id="cart-error" role="alert"></p>
        <button class="btn btn-primary btn-block" id="checkout-btn" type="button">Checkout securely</button>
        <p class="cart-note" style="text-align:center">Pay by card, Apple Pay or Google Pay via Stripe.</p>
      </div>
    </aside>`);
  $("#cart-overlay").addEventListener("click", () => openCart(false));
  $("#cart-close").addEventListener("click", () => openCart(false));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") openCart(false); });
  $("#cart-items").addEventListener("click", (e) => {
    const q = e.target.closest("[data-d]"), r = e.target.closest("[data-rm]");
    if (q) { const i = Number(q.dataset.i); Cart.setQty(i, Cart.items[i].qty + Number(q.dataset.d)); }
    if (r) Cart.setQty(Number(r.dataset.rm), 0);
  });
  $("#checkout-btn").addEventListener("click", checkout);
  $("#promo-form").addEventListener("submit", applyPromo);
  $("#promo-remove").addEventListener("click", () => { Promo.set(null); $("#promo-input").focus(); });
  Promo.load(); Cart.load(); renderCart();
  if (new URLSearchParams(location.search).get("cart") === "open") openCart(true);
}

async function checkout() {
  const btn = $("#checkout-btn"), err = $("#cart-error");
  btn.disabled = true; btn.textContent = "Opening secure checkout…"; err.textContent = "";
  try {
    const res = await fetch("/api/checkout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ items: Cart.items, promo: Promo.off(Cart.lines().reduce((s, l) => s + l.amount, 0)) ? Promo.now.code : undefined }) });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.url) { location.href = data.url; return; }
    if (data.promoInvalid) Promo.set(null);     // ended since it was applied: show the full price before they pay
    err.textContent = data.error || "Checkout isn't available right now. Please try again.";
  } catch {
    err.textContent = "Couldn't reach checkout. Check your connection and try again.";
  }
  btn.disabled = false; btn.textContent = "Checkout securely";
}

// Pressing Back on Stripe's page can bring this page back exactly as it was left, with the button still "Opening…"
window.addEventListener("pageshow", (e) => {
  const btn = $("#checkout-btn"); if (!e.persisted || !btn) return;
  btn.disabled = false; btn.textContent = "Checkout securely";
});

/* ---------- Search (header button on every page) ---------- */
const SEARCH_ICON = `<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg>`;
const SEARCH_MAX = 6;
function mountSearch() {
  document.body.insertAdjacentHTML("beforeend", `
    <dialog class="search-panel" id="search-panel" aria-label="Search shoes">
      <div class="wrap">
        <form class="search-form" action="/shop" role="search">
          ${SEARCH_ICON}
          <label class="sr-only" for="search-input">Search shoes</label>
          <input id="search-input" name="q" type="search" placeholder="Search shoes" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search" maxlength="60">
          <button class="search-close" type="button">Close</button>
        </form>
        <p class="search-status" id="search-status" aria-live="polite"></p>
        <div class="search-results" id="search-results"></div>
        <a class="search-all" id="search-all" href="/shop" hidden></a>
      </div>
    </dialog>`);
  const dlg = $("#search-panel"), input = $("#search-input");
  const show = () => {
    const q = input.value.trim(), list = q ? searchProducts(PRODUCTS, q) : [], base = colourInQuery(PRODUCTS, q);
    $("#search-status").textContent = !q ? "Try a style, colour or type, like “brown loafers”." : list.length ? `${list.length} style${list.length === 1 ? "" : "s"}` : `Nothing found for “${q}”. Try a style name or a colour.`;
    $("#search-results").innerHTML = list.slice(0, SEARCH_MAX).map((p) => {
      const c = base ? p.colourways.find((x) => x.base === base && x.photo) : null, img = c ? c.photo : mainImg(p);
      return `<a class="search-hit" href="/product?m=${encodeURIComponent(p.slug)}${c ? `&c=${encodeURIComponent(c.slug)}` : ""}">
        ${img ? `<img class="${imgClass(img)}" src="${esc(view(img, 160))}" alt="">` : "<span></span>"}
        <span><b>${esc(p.name)}</b><small>${esc(GROUPS[groupOf(p)]?.label || "")}</small></span>
        <span class="price">${priceHTML(p)}</span></a>`;
    }).join("");
    const all = $("#search-all");
    all.hidden = list.length <= SEARCH_MAX;
    all.href = `/shop?q=${encodeURIComponent(q)}`;
    all.textContent = `See all ${list.length} styles`;
  };
  input.addEventListener("input", show);
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); dlg.close(); } });   // browsers would only clear the box
  $(".search-form", dlg).addEventListener("submit", (e) => { if (!input.value.trim()) e.preventDefault(); });
  $(".search-close", dlg).addEventListener("click", () => dlg.close());
  dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });   // click outside the panel
  show();
}
function openSearch() { const dlg = $("#search-panel"); if (!dlg.open) dlg.showModal(); $("#search-input").select(); }

/* ---------- Header & footer ---------- */
function renderChrome() {
  const page = document.body.dataset.page || "";
  const cat = new URLSearchParams(location.search).get("c");
  const link = (href, label, current) => `<a href="${href}"${current ? ' aria-current="page"' : ""}>${label}</a>`;
  const logo = `<a class="brand" href="/" aria-label="YOLO Australia home"><span class="logo" aria-hidden="true"><span>Y</span><span>O</span><span>L</span><span>O</span></span><span class="wordmark">Australia</span></a>`;
  const header = $("#site-header");
  if (header) {
    const saleOn = saleList().length > 0;
    header.innerHTML = `
      <div class="wrap">
        ${logo}
        <nav class="nav" id="nav" aria-label="Main">
          ${saleOn ? link("/shop?c=sale", "Sale", page === "shop" && cat === "sale").replace("<a ", '<a class="nav-sale" ') : ""}
          ${link("/shop", "Shop all", page === "shop" && !cat)}
          ${Object.entries(GROUPS).map(([k, v]) => link(`/shop?c=${k}`, v.label, page === "shop" && cat === k)).join("")}
          ${link("/try-on", "Try on", page === "try-on")}
          ${link("/contact", "Contact", page === "contact")}
          ${link("/account", '<span data-o="acct">Sign in</span>', page === "account").replace("<a ", '<a class="nav-account" ')}
        </nav>
        <div class="header-actions">
          <button class="search-btn" type="button" aria-label="Search shoes" aria-haspopup="dialog">${SEARCH_ICON}</button>
          <a class="account-link" href="/account"${page === "account" ? ' aria-current="page"' : ""}><span class="label" data-o="acct">Sign in</span></a>
          <button class="cart-btn" type="button" aria-label="Open cart"><span class="label">Cart</span> <span class="count">0</span></button>
          <button class="nav-toggle" aria-label="Open menu" aria-expanded="false" aria-controls="nav"><span></span><span></span><span></span></button>
        </div>
      </div>`;
    fetch("/api/account?a=me", { credentials: "same-origin" }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (d?.user) $$('[data-o="acct"]', header).forEach((el) => { el.textContent = (d.user.name || "").split(" ")[0] || "Account"; });
    }).catch(() => {});
    const toggle = $(".nav-toggle", header), nav = $(".nav", header);
    toggle.addEventListener("click", () => { const open = nav.classList.toggle("open"); toggle.setAttribute("aria-expanded", String(open)); });
    $(".cart-btn", header).addEventListener("click", () => openCart(true));
    $(".search-btn", header).addEventListener("click", openSearch);
    const onScroll = () => header.classList.toggle("scrolled", window.scrollY > 30);
    window.addEventListener("scroll", onScroll, { passive: true }); onScroll();
  }
  const footer = $("#site-footer");
  if (footer) {
    const s = CFG.social || {};
    footer.innerHTML = `
      <div class="wrap">
        <div class="footer-grid">
          <div>${logo}<p class="lede">${esc(CFG.tagline || "")}. Shipped across Australia.</p></div>
          <div><h4>Shop</h4>${Object.entries(GROUPS).map(([k, v]) => `<a href="/shop?c=${k}">${v.label}</a>`).join("")}</div>
          <div><h4>Help</h4><a href="/track">Track your order</a><a href="/contact">Contact us</a><a href="/contact#faq">Sizing &amp; delivery</a></div>
          <div><h4>Follow</h4>
            ${s.instagram ? `<a href="${esc(s.instagram)}" target="_blank" rel="noopener">Instagram</a>` : ""}
            ${s.facebook ? `<a href="${esc(s.facebook)}" target="_blank" rel="noopener">Facebook</a>` : ""}
            ${s.youtube ? `<a href="${esc(s.youtube)}" target="_blank" rel="noopener">YouTube</a>` : ""}
          </div>
        </div>
        <div class="footer-bottom"><span>© ${new Date().getFullYear()} ${esc(CFG.brand || "YOLO")}. All rights reserved.</span><span>Prices in AUD, including GST.</span></div>
      </div>`;
  }
}

/* ---------- Product card ---------- */
function productCard(p, base) {
  // With a colour filter on, show (and link to) that colour when there's a photo of it
  const pick = base && base !== "all" ? p.colourways.find((c) => c.base === base && c.photo) : null;
  const img = pick ? pick.photo : mainImg(p);
  const swatches = p.colourways.slice(0, 8).map((c) => `<span class="swatch" style="background:${c.hex}" title="${esc(c.name)}" data-c="${esc(c.slug)}"${c.photo ? ` data-photo="${esc(view(c.photo, 600))}" data-cls="${imgClass(c.photo)}"` : ""}></span>`).join("");
  const tag = onSale(p) || !HERO.label ? "" : HERO.slug === p.slug ? `<span class="badge card-tag"><i></i>${esc(HERO.label)}</span>` : "";
  return `<a class="card tilt reveal" href="/product?m=${encodeURIComponent(p.slug)}${pick ? `&c=${encodeURIComponent(pick.slug)}` : ""}">
      <div class="card-media">${tag}<span class="stock-left" data-stock="${esc(p.slug)}" hidden></span>${img ? `<img class="${imgClass(img)}" src="${esc(view(img, 600))}" alt="${esc(p.name)}" loading="lazy" decoding="async">` : ""}</div>
      <div class="card-body depth-1">
        <div><h3>${esc(p.name)}</h3><div class="cat">${esc(GROUPS[groupOf(p)].label)}${p.colourways.length ? ` · ${p.colourways.length} colour${p.colourways.length > 1 ? "s" : ""}` : ""}</div></div>
        <div class="price">${priceHTML(p)}</div>
      </div>
      <div class="swatches">${swatches}</div>
    </a>`;
}

// Card swatches: hovering one shows that colour's photo; clicking one opens the product in that colour
function bindSwatches(root) {
  if (root.dataset.swatches) return; root.dataset.swatches = "1";
  root.addEventListener("pointerover", (e) => {
    const sw = e.target.closest(".swatch[data-photo]"); if (!sw) return;
    const img = sw.closest(".card")?.querySelector(".card-media img"); if (!img) return;
    img.dataset.orig ||= img.getAttribute("src");
    img.dataset.origCls ||= img.className;
    preload(sw.dataset.photo).then(() => { img.src = sw.dataset.photo; img.className = sw.dataset.cls; });
  });
  root.addEventListener("pointerout", (e) => {
    const card = e.target.closest(".card"); if (!card || card.contains(e.relatedTarget)) return;
    const img = card.querySelector(".card-media img");
    if (img?.dataset.orig) { img.src = img.dataset.orig; img.className = img.dataset.origCls || img.className; }
  });
  root.addEventListener("click", (e) => {
    const sw = e.target.closest(".swatch[data-c]"); if (!sw) return;
    const a = sw.closest("a.card"); if (!a) return;
    e.preventDefault();
    const url = new URL(a.href); url.searchParams.set("c", sw.dataset.c); location.href = url.href;
  });
}

// "Only N left" on product cards: one request for every product's live total, shared by all grids on the page
let stockTotals = null;
function fillStockTags(root = document) {
  const tags = $$(".stock-left[data-stock]", root); if (!tags.length) return;
  stockTotals ||= fetch("/api/stock?all=1").then((r) => (r.ok ? r.json() : null)).then((d) => (d && d.live ? d.totals : null)).catch(() => null);
  stockTotals.then((t) => {
    if (!t) return;
    for (const el of tags) {
      const n = t[el.dataset.stock];
      if (n > 0 && n <= LOW) { el.textContent = `Only ${n} left`; el.hidden = false; }
    }
  });
}

/* ---------- 3D tilt + reveal ---------- */
function bindTilt(root = document) {
  if (reduceMotion || !canHover) return;
  $$(".tilt", root).forEach((el) => {
    if (el.dataset.tiltBound) return;
    el.dataset.tiltBound = "1";
    const max = Number(el.dataset.tiltMax || 10);
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5, y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transition = "transform .1s linear";
      el.style.transform = `perspective(900px) rotateY(${x * max}deg) rotateX(${-y * max}deg)`;
    });
    el.addEventListener("pointerleave", () => { el.style.transition = ""; el.style.transform = ""; });
  });
}
let revealObserver;
function bindReveal(root = document) {
  const items = $$(".reveal:not(.in)", root);
  if (!("IntersectionObserver" in window) || reduceMotion) { items.forEach((el) => el.classList.add("in")); return; }
  revealObserver = revealObserver || new IntersectionObserver((entries) => {
    entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add("in"); revealObserver.unobserve(e.target); } });
  }, { rootMargin: "0px 0px -8% 0px" });
  items.forEach((el, i) => { el.style.transitionDelay = `${(i % 4) * 70}ms`; revealObserver.observe(el); });
}

/* ---------- Motion helpers ---------- */
function splitTitle(el, text) {
  if (!el) return;
  el.setAttribute("aria-label", text);
  let i = 0;
  el.innerHTML = text.split(" ").map((w) => `<span class="word" aria-hidden="true">${[...w].map((c) => `<span class="ch" style="animation-delay:${0.2 + 0.035 * i++}s">${esc(c)}</span>`).join("")}</span>`).join(" ");
}
function bindMagnetic() {
  if (reduceMotion || !canHover) return;
  $$(".magnetic").forEach((el) => {
    el.addEventListener("pointermove", (e) => {
      const r = el.getBoundingClientRect();
      el.style.transform = `translate(${(e.clientX - r.left - r.width / 2) * 0.25}px, ${(e.clientY - r.top - r.height / 2) * 0.35}px)`;
    });
    el.addEventListener("pointerleave", () => { el.style.transform = ""; });
  });
}
function bindProgress() {
  const bar = document.createElement("div"); bar.className = "progress"; document.body.appendChild(bar);
  const upd = () => { const h = document.documentElement.scrollHeight - innerHeight; bar.style.width = `${h > 0 ? (scrollY / h) * 100 : 0}%`; };
  addEventListener("scroll", upd, { passive: true }); upd();
}

/* ---------- Landing hero ---------- */
function initHero() {
  const hero = $("#hero");
  const p = bySlug(HERO.slug) || bySlug(offer.slug) || PRODUCTS[0];
  if (!hero || !p) return;
  splitTitle($("#hero-name"), p.name.replace(/\s+boot$/i, ""));
  const tryBtn = $("#hero-try"); if (tryBtn) tryBtn.href = `/try-on?m=${encodeURIComponent(p.slug)}`;
  $("#hero-sub").textContent = /boot$/i.test(p.name) ? "Boot" : CATEGORIES[p.category].label;
  $("#hero-desc").textContent = p.description || "";
  // Typographic, in the logo's language: heavy "No.1", light tracked words
  const badge = $("#hero-badge");
  badge.className = "hero-eyebrow rise";
  badge.innerHTML = `${HERO.number ? `<b>${esc(HERO.number)}</b>` : ""}${HERO.label ? `<span>${esc(HERO.label)}</span>` : ""}`;
  badge.hidden = !HERO.number && !HERO.label;
  // One big price only: the hero shoe's. The rest of the sale is a quiet line underneath.
  const r = saleRange(p.slug), sale = $("#hero-sale");
  if (sale && r) {
    sale.hidden = false;
    sale.innerHTML = `
      <p class="hs-label">${esc(SALE?.name || "Sale")}</p>
      <p class="hs-pct">${esc(saleOff().text)}</p>
      <p class="hs-line">${esc(saleScope(p.slug))} ${r.same ? "now" : "from"} <b>${aud(r.from)}</b> <s>${wasText(r)}</s></p>
      <a class="hs-link" href="/shop?c=sale">Shop the sale</a>`;
  }
  $("#hero-offer").innerHTML = `${onSale(p) ? `<s class="was">${aud(p.price)}</s>` : ""}<span class="now">${aud(priceNow(p))}</span>${onSale(p) ? `<span class="save">Save ${aud(p.price - priceNow(p))}</span>` : ""}${offer.offerNote ? `<span class="note">${esc(offer.offerNote)}</span>` : ""}`;
  $("#hero-cta").href = `/product?m=${encodeURIComponent(p.slug)}`;

  // CSS fallback animation (used when three.js / WebGL isn't available)
  const stage = $("#run-stage"), runner = $("#runner"), hopEl = $(".hop", runner), img = $("img", hopEl);
  const shot = p.cutoutSide || mainImg(p);
  img.src = shot; img.className = imgClass(shot); img.alt = p.name;
  let running = false;
  async function run() {
    if (running || stage.classList.contains("three")) return;
    running = true; runner.classList.remove("settled");
    if (reduceMotion || !runner.animate) { runner.classList.add("settled"); running = false; return; }
    runner.animate([{ transform: "translateX(-120vw)" }, { transform: "translateX(0)" }], { duration: 1600, easing: "cubic-bezier(.16,.8,.24,1)", fill: "both" });
    for (const [dur, h, rot] of [[340, 60, -8], [320, 44, -6], [300, 26, -4], [280, 12, -2]]) {
      await hopEl.animate([{ transform: "translateY(0) rotate(0)" }, { transform: `translateY(${-h}px) rotate(${rot}deg)`, offset: 0.45 }, { transform: "translateY(0) rotate(0)" }], { duration: dur, easing: "ease-in-out" }).finished;
    }
    runner.classList.add("settled"); running = false;
  }
  $("#replay").addEventListener("click", () => {
    if (stage.classList.contains("three")) window.dispatchEvent(new Event("hero:replay")); else run();
  });
  const startFallback = () => { if (!stage.classList.contains("three")) run(); };
  // hero3d.js sets YOLO_HERO3D = "loading" | "ready" | "failed"
  if (window.YOLO_HERO3D === "failed" || !window.YOLO_HERO3D) startFallback();
  window.addEventListener("hero3d:failed", startFallback);
}

/* ---------- Home sections ---------- */
function initHome() {
  const cats = $("#categories");
  if (cats) {
    const coverFor = { loafers: "polo-horsebit-loafers", formals: "odin", sneakers: "capri", boots: "zane-zipper-boot", women: "series-001", unisex: "essential-vegan" };
    cats.innerHTML = Object.entries(GROUPS).map(([key, c]) => {
      const n = PRODUCTS.filter((p) => groupOf(p) === key).length;
      const cover = bySlug(coverFor[key]) || PRODUCTS.find((p) => groupOf(p) === key);
      const src = cover && mainImg(cover);
      return `<a class="cat-tile tilt reveal" data-tilt-max="8" href="/shop?c=${key}">
          <span class="count">${n} style${n === 1 ? "" : "s"}</span>
          <div class="art depth-2${src && !isCut(src) ? " blend" : ""}">${src ? `<img class="${imgClass(src)}" src="${esc(src)}" alt="" loading="lazy">` : ""}</div>
          <h3 class="depth-1">${c.label}</h3><p class="depth-1">${c.blurb}</p>
        </a>`;
    }).join("");
  }
  const featured = $("#featured");
  if (featured) {
    const picks = ["atlas-chelseaboots", "odin", "polo-horsebit-loafers", "series-001", "capri", "zane-zipper-boot", "monks", "builder-boots"];
    featured.innerHTML = picks.map(bySlug).filter(Boolean).map((p) => productCard(p)).join("");
    fillStockTags(featured); bindSwatches(featured);
  }
}

/* ---------- Shop ---------- */
function initCarousel(list) {
  // CSS 3D fallback; shop3d.js replaces it with a three.js turntable when WebGL is available.
  const wrap = $("#carousel-wrap"), ring = $("#carousel");
  if (!wrap || !ring) return;
  const items = list.slice(0, 10); const n = items.length;
  if (n < 3) { wrap.hidden = true; return; }
  const radius = Math.round(((ring.offsetWidth || 230) + 40) / (2 * Math.tan(Math.PI / n)));
  ring.innerHTML = items.map((p, i) => `
    <a class="c-item" href="/product?m=${encodeURIComponent(p.slug)}" style="transform: rotateY(${(360 / n) * i}deg) translateZ(${radius}px)" draggable="false">
      <img class="${imgClass(mainImg(p))}" src="${esc(mainImg(p))}" alt="${esc(p.name)}" loading="lazy" draggable="false">
      <div><h3>${esc(p.name)}</h3><div class="price">${priceHTML(p)}</div></div>
    </a>`).join("");
  let angle = 0, velocity = reduceMotion ? 0 : -0.12, dragging = false, moved = 0, lastX = 0;
  const apply = () => { ring.style.transform = `translateZ(${-radius}px) rotateY(${angle}deg)`; };
  const tick = () => { if (!dragging) { angle += velocity; velocity += (-0.12 - velocity) * 0.02; apply(); } if (!$("#shop3d")?.classList.contains("three")) requestAnimationFrame(tick); };
  apply(); if (!reduceMotion) requestAnimationFrame(tick);
  wrap.addEventListener("pointerdown", (e) => { dragging = true; moved = 0; lastX = e.clientX; });
  window.addEventListener("pointermove", (e) => { if (!dragging) return; const dx = e.clientX - lastX; lastX = e.clientX; moved += Math.abs(dx); angle += dx * 0.3; velocity = dx * 0.3; apply(); });
  window.addEventListener("pointerup", () => { dragging = false; });
  wrap.addEventListener("click", (e) => { if (moved > 6) { e.preventDefault(); e.stopPropagation(); } }, true);
}

function initShop() {
  const grid = $("#shop-grid");
  if (!grid) return;
  const params = new URLSearchParams(location.search);
  const hasSale = saleList().length > 0;
  const validCat = (c) => Boolean(GROUPS[c]) || (c === "sale" && hasSale);
  const inCat = (p, c) => c === "all" || (c === "sale" ? saleList().includes(p) : groupOf(p) === c);
  const state = { cat: validCat(params.get("c")) ? params.get("c") : "all", colour: "all", sort: "featured", q: (params.get("q") || "").trim().slice(0, 60) };
  const colours = Array.from(new Set(PRODUCTS.flatMap((p) => p.colourways.map((c) => c.base)))).filter((c) => c !== "Assorted").sort();
  const catChips = $("#cat-filters");
  catChips.innerHTML = [["all", "All"], ...(hasSale ? [["sale", "Sale"]] : []), ...Object.entries(GROUPS).map(([k, v]) => [k, v.label])]
    .map(([k, l]) => `<button type="button" class="chip" data-cat="${k}" aria-pressed="${state.cat === k}">${l}</button>`).join("");
  const colourSel = $("#colour-filter");
  colourSel.innerHTML = `<option value="all">All colours</option>` + colours.map((c) => `<option value="${c}">${c}</option>`).join("");
  const showcase = PRODUCTS.filter((p) => inCat(p, state.cat)).filter((p) => p.cutout);
  window.YOLO_SHOWCASE = showcase.slice(0, 12);
  window.dispatchEvent(new Event("shop:showcase"));
  initCarousel(showcase);

  function render() {
    let list = searchProducts(PRODUCTS, state.q).filter((p) => inCat(p, state.cat) && (state.colour === "all" || p.colourways.some((c) => c.base === state.colour)));
    if (state.sort === "price-asc") list = list.slice().sort((a, b) => priceNow(a) - priceNow(b));
    if (state.sort === "price-desc") list = list.slice().sort((a, b) => priceNow(b) - priceNow(a));
    if (state.sort === "name") list = list.slice().sort((a, b) => a.name.localeCompare(b.name));
    grid.innerHTML = list.length ? list.map((p) => productCard(p, state.colour === "all" ? colourInQuery(PRODUCTS, state.q) : state.colour)).join("")
      : state.q ? `<p class="empty">Nothing found for “${esc(state.q)}”${state.cat !== "all" || state.colour !== "all" ? " with these filters" : ""}. <button type="button" class="link-btn" id="clear-search">Show all styles</button></p>` : `<p class="empty">No styles match those filters.</p>`;
    $("#result-count").textContent = `${list.length} style${list.length === 1 ? "" : "s"}`;
    $("#shop-title").textContent = state.cat === "all" ? "Shop all" : state.cat === "sale" ? (SALE?.name || "Sale") : GROUPS[state.cat].label;
    $$(".chip", catChips).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.cat === state.cat)));
    bindTilt(grid); bindReveal(grid); fillStockTags(grid); bindSwatches(grid);
  }
  catChips.addEventListener("click", (e) => {
    const b = e.target.closest(".chip"); if (!b) return;
    state.cat = b.dataset.cat;
    const url = new URL(location.href);
    if (state.cat === "all") url.searchParams.delete("c"); else url.searchParams.set("c", state.cat);
    history.replaceState(null, "", url);
    render();
  });
  const box = $("#shop-search");
  box.value = state.q;
  let typing;
  const setQuery = (q) => {
    state.q = q.trim();
    const url = new URL(location.href);
    if (state.q) url.searchParams.set("q", state.q); else url.searchParams.delete("q");
    history.replaceState(null, "", url);
    render();
  };
  box.addEventListener("input", () => { clearTimeout(typing); typing = setTimeout(() => setQuery(box.value), 150); });
  grid.addEventListener("click", (e) => {
    if (!e.target.closest("#clear-search")) return;
    box.value = ""; state.cat = "all"; state.colour = "all"; colourSel.value = "all";
    history.replaceState(null, "", "/shop"); setQuery(""); box.focus();
  });
  colourSel.addEventListener("change", () => { state.colour = colourSel.value; render(); });
  $("#sort").addEventListener("change", (e) => { state.sort = e.target.value; render(); });
  render();
  if (state.q) $("#cat-filters").scrollIntoView();   // came from the header search: go straight to the results
}

/* ---------- Product page ---------- */
function initProduct() {
  const root = $("#pdp");
  if (!root) return;
  const params = new URLSearchParams(location.search);
  const p = bySlug(params.get("m"));
  if (!p) { root.innerHTML = `<div><h1>Style not found</h1><p class="lede">That shoe isn't in the range any more. <a href="/shop">Browse all styles</a>.</p></div>`; return; }
  document.title = `${p.name} — ${CFG.brand}`;
  $('meta[name="description"]')?.setAttribute("content", `${p.name} by YOLO. ${aud(priceNow(p))}. ${p.description || CATEGORIES[p.category].blurb} Shipped across Australia.`);

  // Opening colour: the one in the link, else the one the main photo shows, else the first with a photo
  let colour = p.colourways.find((c) => c.slug === params.get("c"))
    || (p.cutout && p.colourways.find((c) => c.photo === p.cutout))
    || p.colourways.find((c) => c.photo) || p.colourways[0] || null;
  let fitPanel = null;
  let size = sizesFor(p, colour).includes(Number(params.get("s"))) ? Number(params.get("s")) : null, live = null; // live: from /api/stock

  root.innerHTML = `
    <div class="gallery">
      <div class="stage" id="stage">
        <div class="grid-bg"></div><div class="plinth"></div>
        <div class="turntable" id="turntable"><img class="cut" id="main-img" alt="" draggable="false"></div>
        <p class="stage-note" id="stage-note" hidden></p>
        <div class="stage-hint">Drag to turn</div>
      </div>
      <div class="thumbs" id="thumbs"></div>
    </div>
    <div>
      <div class="breadcrumb"><a href="/shop">Shop</a> / <a href="/shop?c=${groupOf(p)}">${GROUPS[groupOf(p)].label}</a></div>
      ${onSale(p) ? `<p class="hs-label">${esc(SALE?.name || "On sale")}</p>` : HERO.slug === p.slug && HERO.label ? `<span class="badge"><i></i>${esc(HERO.label)}</span>` : ""}
      <h1>${esc(p.name)}</h1>
      <div class="price-lg${onSale(p) ? " is-sale" : ""}">${aud(priceNow(p))}${onSale(p) ? `<s>${aud(p.price)}</s>` : ""}</div>
      ${p.description ? `<p class="desc">${esc(p.description)}</p>` : ""}
      <div id="colour-block">
        <div class="opt-label">Colour <b id="colour-name"></b></div>
        <div class="colour-opts" id="colour-opts"></div>
      </div>
      <div class="opt-label">Size (EU) <b id="size-name"></b><span class="live-dot" id="live-dot" hidden>Live stock</span></div>
      <div class="size-opts" id="size-opts"></div>
      <p class="size-note" id="size-note"></p>
      <div class="enquire">
        <button class="btn btn-primary" id="add-btn" type="button">Add to cart</button>
        <a class="btn" id="try-btn" href="#try-on">Find my size</a>
      </div>
      <p class="size-note" id="add-msg" role="status"></p>
      <ul class="pdp-points">
        <li><strong>Category</strong> ${CATEGORIES[p.category].label}</li>
        <li><strong>Delivery</strong> Australia-wide. ${aud(SHOP.shipping.flatRate)} flat, free over ${aud(SHOP.shipping.freeOver)}.</li>
        <li><strong>Payment</strong> Card, Apple Pay or Google Pay, secured by Stripe.</li>
      </ul>
    </div>`;

  // Photos: the gallery plus any colour photo that isn't in it already
  const colourPics = [...p.colourways.map((c) => c.photo), ...Object.values(p.variantPhotos || {})].filter(Boolean);
  const pics = Array.from(new Set([...gallery(p), ...colourPics]));
  const mainEl = $("#main-img"), table = $("#turntable"), note = $("#stage-note");
  let shown = null, token = 0;
  // Show a photo on the stage, cross-fading from the one before
  async function showSrc(src, label) {
    if (!src) return;
    note.hidden = true;
    $$("#thumbs button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.src === src)));
    if (src === shown) return;
    shown = src; const mine = ++token;
    mainEl.classList.add("is-swapping");
    await Promise.all([preload(view(src)), new Promise((r) => setTimeout(r, reduceMotion ? 0 : 140))]);
    if (mine !== token) return;                       // a newer choice won
    mainEl.src = view(src); mainEl.className = imgClass(src) + " is-swapping";
    table.classList.toggle("blend", !isCut(src));
    $("#stage").classList.toggle("is-photo", !isCut(src));   // studio photos cover the grid, so fade it out
    mainEl.alt = label || `${p.name}, photo ${pics.indexOf(src) + 1} of ${pics.length}`;
    requestAnimationFrame(() => mainEl.classList.remove("is-swapping"));
  }
  // Show the photo for a colour; without one, keep the current photo and say so
  function showColour(name, src) {
    if (src) { showSrc(src, `${p.name} in ${name}`); return; }
    showSrc(pics[0]);
    // Only say so when other colours do have their own photos (otherwise the main photo is the shoe)
    if (!p.colourways.some((c) => c.photo)) return;
    note.textContent = `Photo coming soon for ${name}. Shown in another colour.`;
    note.hidden = !name;
  }
  $("#thumbs").innerHTML = pics.length > 1 ? pics.map((src, i) => `<button type="button" data-src="${esc(src)}" aria-label="Photo ${i + 1}" aria-pressed="false"><img class="${imgClass(src)}" src="${esc(view(src, 160))}" alt="" loading="lazy"></button>`).join("") : "";
  // A photo that belongs to a colour also picks that colour (the current one first, if it shares the photo)
  $$("#thumbs button").forEach((b) => b.addEventListener("click", () => {
    const src = b.dataset.src;
    const c = colour && colour.photo === src ? colour : p.colourways.find((x) => x.photo === src);
    if (c && c !== colour) { colourOpts.querySelector(`.colour-opt[data-c="${c.slug}"]`)?.click(); return; }
    const pref = $("#pref"), v = pref && p.variants.find((x) => variantPhoto(p, x) === src);
    if (v && pref.value !== v) { pref.value = v; pref.dispatchEvent(new Event("change")); return; }
    showSrc(src);
  }));
  bindTurntable($("#stage"), table);
  colourPics.forEach((src) => { const im = new Image(); im.src = view(src); });   // warm the cache so switching is instant

  const colourOpts = $("#colour-opts");
  if (!p.colourways.length) {
    $("#colour-block").innerHTML = p.variants && p.variants.length
      ? `<div class="opt-label"><label for="pref">Preferred colour</label></div><select class="pref-select" id="pref">${p.variants.map((v) => `<option>${esc(v)}</option>`).join("")}</select><p class="size-note">We'll confirm your colour after you order. If it's unavailable, we'll offer a swap or a full refund.</p>`
      : "";
    const pref = $("#pref");
    if (pref) {
      const v = p.variants.find((x) => x.toLowerCase() === (params.get("c") || "").toLowerCase());
      if (v) pref.value = v;
      const showPref = () => (variantPhoto(p, pref.value) ? showColour(pref.value, variantPhoto(p, pref.value)) : showSrc(shown || pics[0]));
      pref.addEventListener("change", () => { showPref(); const url = new URL(location.href); url.searchParams.set("c", pref.value); history.replaceState(null, "", url); });
      showPref();
    } else showSrc(pics[0]);
  } else {
    colourOpts.innerHTML = p.colourways.map((c) => `<button type="button" class="colour-opt${c.photo ? " has-photo" : ""}" data-c="${c.slug}" aria-pressed="false">${c.photo ? `<span class="colour-pic"><img class="${imgClass(c.photo)}" src="${esc(view(c.photo, 160))}" alt="" loading="lazy"></span>` : ""}<span class="swatch" style="background:${c.hex}"></span>${esc(c.name)}</button>`).join("");
    colourOpts.addEventListener("click", (e) => {
      const b = e.target.closest(".colour-opt"); if (!b) return;
      colour = p.colourways.find((c) => c.slug === b.dataset.c);
      if (size && stockFor(size) <= 0) size = null;
      const url = new URL(location.href); url.searchParams.set("c", colour.slug); history.replaceState(null, "", url);
      showColour(colour.name, colourPhoto(p, colour));
      update();
      fitPanel?.refresh();
    });
    // Hovering a colour previews it; moving away goes back to the chosen one
    if (canHover) {
      colourOpts.addEventListener("pointerover", (e) => {
        const b = e.target.closest(".colour-opt"); if (!b) return;
        const c = p.colourways.find((x) => x.slug === b.dataset.c);
        if (colourPhoto(p, c)) showSrc(colourPhoto(p, c), `${p.name} in ${c.name}`);
      });
      colourOpts.addEventListener("pointerleave", () => showColour(colour.name, colourPhoto(p, colour)));
    }
    showColour(colour.name, colourPhoto(p, colour));
  }
  const sizeOpts = $("#size-opts");
  sizeOpts.addEventListener("click", (e) => {
    const b = e.target.closest(".size-opt"); if (!b || b.disabled) return;
    size = Number(b.dataset.s); update();
  });

  // Stock for a size: live sheet data when available, otherwise the catalogue's snapshot
  function stockFor(s) {
    if (live) {
      const m = colour ? live.colours?.[colour.slug] : live.any;
      return m ? m[s] || 0 : 0;
    }
    const sizes = colour && colour.sizes;
    return !sizes || sizes.includes(s) ? 1 : 0;
  }

  function update() {
    if (colour) {
      $("#colour-name").textContent = colour.name;
      $$(".colour-opt", colourOpts).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.c === colour.slug)));
    }
    const sizes = sizesFor(p, colour);
    const anyStock = sizes.some((s) => stockFor(s) > 0);
    sizeOpts.innerHTML = sizes.map((s) => {
      const n = stockFor(s);
      const few = live && n > 0 && n <= LOW;
      return `<button type="button" class="size-opt${few ? " is-low" : ""}" data-s="${s}" ${n > 0 ? "" : "disabled"} aria-pressed="${size === s}" ${few ? `aria-label="EU ${s}, only ${n} left"` : ""}>${s}${few ? `<small>${n} left</small>` : ""}</button>`;
    }).join("");
    $("#live-dot").hidden = !live;
    $("#size-name").textContent = size ? `EU ${size}` : "";
    const low = live && size ? stockFor(size) : 0;
    const left = live ? (colour ? live.left?.[colour.slug] : live.left) || 0 : 0;
    $("#size-note").textContent = !anyStock ? "Sold out in this colour. Message us to ask about restocks."
      : size && live && low <= LOW ? `Only ${low} left in EU ${size}.`
      : live && left <= LOW ? `Only ${left} left in this colour.`
      : "Crossed-out sizes are sold out in this colour.";
    const addBtn = $("#add-btn");
    addBtn.disabled = !anyStock;
    addBtn.textContent = !anyStock ? "Sold out" : size ? `Add to cart — EU ${size}` : "Add to cart";
  }

  $("#add-btn").addEventListener("click", () => {
    const msg = $("#add-msg");
    if (!size) { msg.textContent = "Choose your size first."; sizeOpts.querySelector(".size-opt:not([disabled])")?.focus(); return; }
    Cart.add({ slug: p.slug, colour: colour ? colour.slug : null, size, qty: 1, note: $("#pref")?.value || "" });
    msg.textContent = `Added ${p.name}${colour ? " (" + colour.name + ")" : ""}, EU ${size}.`;
    $$(".cart-btn").forEach((b) => { b.classList.remove("bump"); void b.offsetWidth; b.classList.add("bump"); });
    openCart(true);
  });

  update();

  // Size finder, right on the product page
  root.insertAdjacentHTML("afterend", `
    <section class="fit-section wrap" id="try-on">
      <div class="section-head"><div><p class="eyebrow">Your size</p><h2>Find your size in ${esc(p.name)}</h2></div></div>
      <div id="pdp-fit"></div>
    </section>`);
  import("/assets/js/tryon.js?v=13").then(({ mountFitPanel }) => {
    fitPanel = mountFitPanel(document.getElementById("pdp-fit"), {
      products: PRODUCTS, slug: p.slug,
      sizes: () => sizesFor(p, colour),
      getColour: () => (colour ? { hex: colour.hex, name: colour.name } : null),
      onPickSize: (eu) => {
        if (stockFor(eu) > 0) { size = eu; update(); $("#add-msg").textContent = `EU ${eu} selected. Add it to your cart when you're ready.`; }
        else $("#add-msg").textContent = `EU ${eu} is sold out in this colour. Try another colour or message us about restocks.`;
        document.getElementById("add-btn").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });
      }
    });
  }).catch((e) => console.info("Fit panel unavailable", e));
  fetch(`/api/stock?slug=${encodeURIComponent(p.slug)}`).then((r) => (r.ok ? r.json() : null)).then((d) => {
    if (!d || !d.live) return;
    live = d; if (size && stockFor(size) <= 0) size = null;
    // No colour in the link and the one shown is sold out: open on a colour we do have
    const inStock = colour && !params.get("c") && !live.left?.[colour.slug] && p.colourways.find((c) => live.left?.[c.slug] > 0);
    if (inStock) colourOpts.querySelector(`.colour-opt[data-c="${inStock.slug}"]`).click(); else update();
  }).catch(() => {});
}

function bindTurntable(stage, table) {
  if (!stage || !table) return;
  let rotY = 0, rotX = 0, dragging = false, lastX = 0, lastY = 0, idle = !reduceMotion; const t0 = performance.now();
  const apply = () => { table.style.transform = `rotateX(${rotX}deg) rotateY(${rotY}deg)`; };
  const tick = (t) => { if (idle && !dragging) { rotY = Math.sin((t - t0) / 1800) * 16; rotX = 4; apply(); } if (idle) requestAnimationFrame(tick); };
  if (!reduceMotion) requestAnimationFrame(tick);
  stage.addEventListener("pointerdown", (e) => { dragging = true; idle = false; lastX = e.clientX; lastY = e.clientY; stage.setPointerCapture(e.pointerId); stage.style.cursor = "grabbing"; });
  stage.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    rotY = Math.max(-45, Math.min(45, rotY + (e.clientX - lastX) * 0.45));
    rotX = Math.max(-12, Math.min(22, rotX - (e.clientY - lastY) * 0.3));
    lastX = e.clientX; lastY = e.clientY; apply();
  });
  const end = () => { dragging = false; stage.style.cursor = ""; };
  stage.addEventListener("pointerup", end); stage.addEventListener("pointercancel", end);
}

/* ---------- Contact page ---------- */
function initContact() {
  const form = $("#enquiry-form");
  if (!form) return;
  const productSel = $("#f-product");
  productSel.innerHTML = `<option value="">General enquiry</option>` + PRODUCTS.map((p) => `<option value="${p.slug}">${esc(p.name)} — ${aud(priceNow(p))}</option>`).join("");
  const params = new URLSearchParams(location.search);
  const p = bySlug(params.get("m"));
  if (p) {
    productSel.value = p.slug;
    const c = p.colourways.find((x) => x.slug === params.get("c"));
    $("#f-message").value = `I'm interested in ${p.name}${c ? " in " + c.name : ""}${params.get("s") ? ", size EU " + params.get("s") : ""}.\n\n`;
  }
  const mail = (subject, body) => (CFG.email ? `mailto:${CFG.email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : "");
  $("#contact-details").innerHTML =
    (CFG.email ? `<p>Email: <a href="mailto:${esc(CFG.email)}">${esc(CFG.email)}</a></p>` : "") +
    (CFG.whatsappNumber ? `<p>WhatsApp: <a href="https://wa.me/${esc(CFG.whatsappNumber)}" target="_blank" rel="noopener">Message us</a></p>` : "");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const data = new FormData(form); const prod = bySlug(data.get("product"));
    const body = [`Name: ${data.get("name")}`, `Email: ${data.get("email")}`, data.get("phone") ? `Phone: ${data.get("phone")}` : null,
      data.get("postcode") ? `Postcode: ${data.get("postcode")}` : null, prod ? `Product: ${prod.name}` : null, "", String(data.get("message") || "")].filter((l) => l !== null).join("\n");
    const href = mail(prod ? `Enquiry: ${prod.name}` : "Website enquiry", body);
    if (href) window.location.href = href;
    $("#form-status").textContent = `Your email app should open with your message ready to send. If it doesn't, email us at ${CFG.email || ""}.`;
  });
}

/* ---------- End of Year Sale moment (landing page, under the hero) ---------- */
function initSale() {
  const el = $("#eoy"), off = saleOff(), r = saleRange();
  if (!el || !off) return;
  const name = SALE?.name || "Sale";
  const shoes = saleList().filter((p) => p.cutout).sort((a, b) => pctOff(b) - pctOff(a)).slice(0, 6);
  let i = 0;
  const letters = [...name].map((c) => `<span style="--i:${i++}">${c === " " ? "&nbsp;" : esc(c)}</span>`).join("");
  el.hidden = false;
  el.innerHTML = `
    <span class="eoy-ghost" aria-hidden="true">YOLO</span>
    <div class="wrap eoy-inner">
      <span class="logo eoy-logo" aria-hidden="true"><span>Y</span><span>O</span><span>L</span><span>O</span></span>
      <h2 class="eoy-name" aria-label="${esc(name)}"><span aria-hidden="true">${letters}</span></h2>
      <p class="eoy-big" aria-label="${esc(off.text)}"><span aria-hidden="true">
        ${off.upTo ? `<span class="eoy-upto">Up to</span>` : ""}<span class="eoy-num">${off.max}</span><span class="eoy-side"><span class="eoy-pct">%</span><span class="eoy-off">Off</span></span>
      </span></p>
      <p class="eoy-line">${esc(saleScope())} from <b>${aud(r.from)}</b> <s>${wasText(r)}</s></p>
      <div class="eoy-shoes">${shoes.map((p, n) => `
        <a class="eoy-shoe" style="--i:${n}" href="/product?m=${encodeURIComponent(p.slug)}">
          <img class="${imgClass(mainImg(p))}" src="${esc(mainImg(p))}" alt="" loading="lazy" draggable="false">
          <span class="eoy-shoe-name">${esc(p.name)}</span>
          <span class="eoy-shoe-price"><b>${aud(priceNow(p))}</b> <s>${aud(p.price)}</s> <i>−${pctOff(p)}%</i></span>
        </a>`).join("")}</div>
      <a class="btn eoy-cta magnetic" href="/shop?c=sale">Shop the sale</a>
    </div>`;

  const num = $(".eoy-num", el);
  const play = () => {
    el.classList.add("in");
    if (reduceMotion) return;
    const t0 = performance.now(), dur = 1600;
    const tick = (t) => {
      const k = Math.min(1, (t - t0 - 450) / dur), e = k < 0 ? 0 : 1 - Math.pow(2, -10 * k);
      num.textContent = Math.round(off.max * e);
      if (k < 1) requestAnimationFrame(tick);
    };
    num.textContent = "0"; requestAnimationFrame(tick);
  };
  if (reduceMotion || !("IntersectionObserver" in window)) { play(); return; }
  const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); play(); } }, { threshold: 0.3 });
  io.observe(el);
  // Scroll-linked depth: --p runs 0 → 1 while the section crosses the screen
  let queued = false;
  const upd = () => { queued = false; const b = el.getBoundingClientRect(); el.style.setProperty("--p", Math.max(0, Math.min(1, (innerHeight - b.top) / (innerHeight + b.height))).toFixed(3)); };
  addEventListener("scroll", () => { if (!queued) { queued = true; requestAnimationFrame(upd); } }, { passive: true }); upd();
}

/* ---------- Order success ---------- */
function initSuccess() {
  if (document.body.dataset.page !== "success") return;
  Cart.clear(); Promo.set(null);
}

function boot() {
  renderChrome();
  mountCart(); mountSearch();
  initHero(); initSale(); initHome(); initShop(); initProduct(); initContact(); initSuccess();
  bindTilt(); bindReveal(); bindMagnetic(); bindProgress();
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();

export { Cart, openCart };
