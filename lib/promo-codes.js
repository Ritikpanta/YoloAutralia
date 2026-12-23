// Promo codes (Admin → Promo codes). They live in Stripe as promotion codes, so Stripe itself enforces the
// expiry date, the number of uses and the minimum spend, and the same code also works on Stripe's payment page.
import { stripe } from "./stripe.js";
// Promotion codes changed shape in this API version, so these calls always ask for it by name.
const V = { version: "2025-09-30.clover" };
const EXPAND = "expand[]=data.promotion.coupon";
const round2 = (n) => Math.round(n * 100) / 100;

export const cleanCode = (c) => String(c || "").trim().toUpperCase().replace(/\s+/g, "");
const money = (n) => "A$" + (n % 1 ? n.toFixed(2) : n);

function view(p) {
  const c = p.promotion?.coupon;
  if (!c || typeof c !== "object") return null;
  const type = c.percent_off ? "percent" : "amount";
  if (type === "amount" && c.currency !== "aud") return null;
  const now = Date.now() / 1000;
  const ended = p.expires_at && p.expires_at < now, usedUp = p.max_redemptions && p.times_redeemed >= p.max_redemptions;
  return { id: p.id, code: p.code, type, value: type === "percent" ? c.percent_off : c.amount_off / 100,
    minSpend: (p.restrictions?.minimum_amount || 0) / 100, maxUses: p.max_redemptions || null, used: p.times_redeemed || 0,
    expires: p.expires_at || null, status: ended ? "Expired" : usedUp ? "Used up" : p.active ? "Active" : "Off" };
}

export async function listPromoCodes() {
  const d = await stripe(`promotion_codes?limit=100&${EXPAND}`, null, "GET", V);
  return (d.data || []).map(view).filter(Boolean);
}

// Last second of a yyyy-mm-dd day in Sydney (handles daylight saving) as a Unix time
export function endOfDaySydney(day) {
  const m = String(day || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 59);
  if (new Date(utc).toISOString().slice(0, 10) !== day) return null;
  const at = (ms) => { const p = Object.fromEntries(new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(ms).map((x) => [x.type, x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second); };
  let t = utc; for (let i = 0; i < 2; i++) t += utc - at(t);
  return Math.floor(t / 1000);
}

// Checks what the admin typed. Returns { error } or { promo }.
export function cleanPromoInput(b, now = Date.now()) {
  const code = cleanCode(b.code), type = b.type === "amount" ? "amount" : "percent", value = round2(Number(b.value));
  const blank = (v) => v === "" || v == null;
  const minSpend = blank(b.minSpend) ? 0 : round2(Number(b.minSpend)), maxUses = blank(b.maxUses) ? null : Number(b.maxUses);
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return { error: "Codes need 3 to 30 letters or numbers, with no spaces." };
  if (type === "percent" && !(value >= 1 && value <= 90)) return { error: "Enter a percentage from 1 to 90." };
  if (type === "amount" && !(value >= 1 && value <= 1000)) return { error: "Enter an amount from A$1 to A$1000." };
  if (!(minSpend >= 0 && minSpend <= 10000)) return { error: "The minimum spend isn't valid." };
  // A code that makes an order free would skip payment, and the order would never be recorded
  if (type === "amount" && minSpend <= value) return { error: `With ${money(value)} off, set a minimum spend above ${money(value)}.` };
  if (maxUses !== null && !(Number.isInteger(maxUses) && maxUses >= 1 && maxUses <= 100000)) return { error: "The number of uses must be a whole number, 1 or more." };
  let expires = null;
  if (!blank(b.expires)) {
    expires = endOfDaySydney(b.expires);
    if (!expires) return { error: "The end date isn't valid." };
    if (expires * 1000 <= now) return { error: "The end date has already passed." };
  }
  return { promo: { code, type, value, minSpend, maxUses, expires } };
}

export async function createPromoCode(p) {
  const off = p.type === "percent" ? { percent_off: p.value } : { amount_off: Math.round(p.value * 100), currency: "aud" };
  const coupon = await stripe("coupons", { ...off, duration: "once", name: p.code }, "POST", V);
  try {
    return await stripe("promotion_codes", { promotion: { type: "coupon", coupon: coupon.id }, code: p.code,
      max_redemptions: p.maxUses, expires_at: p.expires,
      restrictions: p.minSpend ? { minimum_amount: Math.round(p.minSpend * 100), minimum_amount_currency: "aud" } : undefined }, "POST", V);
  } catch (e) {
    await stripe(`coupons/${coupon.id}`, null, "DELETE", V).catch(() => {});   // don't leave a half-made discount behind
    throw e;
  }
}

export async function setPromoActive(id, active) {
  if (!/^promo_\w+$/.test(String(id))) throw new Error("Stripe promo: unknown code");
  return stripe(`promotion_codes/${id}`, { active: Boolean(active) }, "POST", V);
}

export const promoText = (p) => (p.type === "percent" ? `${p.value}% off` : `${money(p.value)} off`);
// Off the shoes only, never the shipping (Stripe does the same)
export const promoDiscount = (p, subtotal) => round2(Math.min(subtotal, p.type === "percent" ? subtotal * p.value / 100 : p.value));

// Is this code good for a cart worth `subtotal`? Returns { promo } or { error } in words for the customer.
export async function checkPromo(raw, subtotal) {
  const code = cleanCode(raw);
  const no = { error: "That code isn't valid or has ended." };
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return no;
  const d = await stripe(`promotion_codes?active=true&limit=1&code=${encodeURIComponent(code)}&${EXPAND}`, null, "GET", V);
  const promo = d.data?.[0] ? view(d.data[0]) : null;
  if (!promo || promo.status !== "Active" || d.data[0].customer) return no;
  if (subtotal < promo.minSpend) return { error: `${promo.code} needs a cart of ${money(promo.minSpend)} or more, before shipping.` };
  return { promo };
}
