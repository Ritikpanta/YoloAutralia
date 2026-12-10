// Promotions the admin controls (Admin → Promotions), saved as one JSON row in the "Website Settings" tab:
//   sale: { active, name, items: { [slug]: salePrice } }   which shoes are in the sale and at what price
//   hero: { slug, number, label }                           the landing-page shoe, e.g. "No.1" + "Best seller"
// Until an admin saves, the defaults come from lib/shop-config.js (saleEvent) and assets/js/config.js (offer).
// allProducts() stamps each product with `promo` (its sale price, or null) so the shop and checkout agree.
import { SHOP } from "./shop-config.js";
import { sheetsConfigured, readTab, writeRow, appendRows, ensureTab } from "./sheets.js";

export const SETTINGS_TAB = "Website Settings";
const HEADERS = ["Key", "Updated (Sydney)", "Updated by", "Value JSON"];
const KEY = "promotions";
const DEFAULT_HERO = { slug: "atlas-chelseaboots", number: "No.1", label: "Best seller" };
let cache = { at: 0, value: null };
const sydney = () => new Date().toLocaleString("en-AU", { timeZone: "Australia/Sydney", hour12: false });
const str = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Built-in defaults: the category sale in shop-config, applied to the given products.
export function defaultPromotions(products) {
  const ev = SHOP.saleEvent || {};
  const items = {};
  if (ev.active) for (const p of products) { const n = Number(ev.items?.[p.slug] ?? ev.prices?.[p.category]); if (n > 0 && n < p.price) items[p.slug] = n; }
  return { sale: { active: Boolean(ev.active), name: ev.name || "Sale", items }, hero: { ...DEFAULT_HERO }, saved: false };
}

// The saved promotions, or null if none saved yet / sheet unreachable (callers then use the defaults).
export async function savedPromotions({ fresh = false } = {}) {
  if (!fresh && cache.value !== null && Date.now() - cache.at < 30_000) return cache.value || null;
  let value = false;
  if (sheetsConfigured()) {
    try {
      const row = (await readTab(SETTINGS_TAB)).find((r) => r.Key === KEY);
      if (row) value = JSON.parse(row["Value JSON"]);
    } catch (e) { console.error("Website Settings read failed; using defaults", e); }
  }
  cache = { at: Date.now(), value };
  return value || null;
}

export async function promotionsFor(products, opts) {
  const saved = await savedPromotions(opts);
  return saved ? { ...saved, saved: true } : defaultPromotions(products);
}

// Stamp products with their promotion price (null = not in the sale). Returns new objects.
export function applyPromotions(products, promo) {
  const items = promo?.sale?.active ? promo.sale.items || {} : {};
  return products.map((p) => {
    const n = Number(items[p.slug]);
    return { ...p, promo: n > 0 && n < p.price ? n : null };
  });
}

// What the shop pages need to know (no prices: those are on each product)
export function publicPromotions(promo) {
  return { sale: { active: Boolean(promo.sale?.active), name: promo.sale?.name || "Sale" }, hero: promo.hero || DEFAULT_HERO };
}

// Validate what the admin page sent. Returns { promo } or { error }.
export function cleanPromotions(input, products) {
  const bySlug = new Map(products.map((p) => [p.slug, p]));
  const s = input?.sale || {}, h = input?.hero || {};
  const name = str(s.name, 40);
  const active = Boolean(s.active);
  if (active && !name) return { error: "Give the sale a name, e.g. End of Year Sale." };
  const items = {};
  for (const [slug, raw] of Object.entries(s.items || {})) {
    const p = bySlug.get(slug);
    if (!p) continue;                                   // product removed since the page loaded
    const n = Math.round(Number(raw) * 100) / 100;
    if (!(n > 0)) return { error: `Enter a sale price for ${p.name}.` };
    if (n >= p.price) return { error: `${p.name}: the sale price (A$${n}) has to be lower than its normal price (A$${p.price}).` };
    items[slug] = n;
  }
  if (active && !Object.keys(items).length) return { error: "Tick at least one shoe for the sale, or switch the sale off." };
  const hp = bySlug.get(h.slug);
  if (!hp || hp.hidden) return { error: "Choose a shoe for the landing page that is showing in the shop." };
  const hero = { slug: hp.slug, number: str(h.number, 8), label: str(h.label, 28) };
  return { promo: { sale: { active, name: name || "Sale", items }, hero } };
}

export async function savePromotions(promo, { by }) {
  await ensureTab(SETTINGS_TAB, HEADERS);
  const row = (await readTab(SETTINGS_TAB)).find((r) => r.Key === KEY);
  const values = [KEY, sydney(), by, JSON.stringify(promo)];
  if (row) await writeRow(SETTINGS_TAB, row._row, values); else await appendRows(SETTINGS_TAB, [values]);
  cache = { at: 0, value: null };
}

export function forgetPromotions() { cache = { at: 0, value: null }; }
