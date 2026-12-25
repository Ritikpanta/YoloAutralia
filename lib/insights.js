// Plain-rule suggestions for the admin overview. No guessing or forecasting: every line is worked out from the
// Web Orders tab, Master Inventory and which settings exist on Vercel, and says what it's based on.
// Levels: "urgent" (customers or money affected now), "warn" (worth doing this week), "tip" (an idea), "ok".

const SIZES = [35, 36, 37, 38, 39, 40, 41, 42, 43];
const rangeOf = (r) => r.range || [39, 40, 41, 42, 43];   // sizes this colour is made in
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const aud = (n) => "A$" + Math.round(n).toLocaleString("en-AU");

// Which settings are present (never their values).
export function storeHealth(env = process.env) {
  const key = String(env.STRIPE_SECRET_KEY || "");
  return {
    payments: Boolean(key),
    testMode: key.startsWith("sk_test_") || key.startsWith("rk_test_"),
    webhook: Boolean(env.STRIPE_WEBHOOK_SECRET),
    gst: Boolean(env.STRIPE_GST_RATE_ID),
    sheet: Boolean(env.GOOGLE_SERVICE_ACCOUNT_JSON)
  };
}

/**
 * @param {object} a
 * @param {Array} a.orders   cleaned orders (all time), each {when, items:[{qty,label,size}], total, stock, notes}
 * @param {Array} a.rows     stock rows [{model, colourway, sizes:{39..43}, bulk, sized, total, label, live, sold, soldAll90}]
 * @param {number} a.days    selected period
 * @param {object} a.health  storeHealth()
 * @param {number} a.freeOver free-shipping threshold
 */
export function buildInsights({ orders, rows, days, health, freeOver }) {
  const out = [];
  const add = (level, title, detail, view = null) => out.push({ level, title, detail, view });
  const now = Date.now();
  const inRange = orders.filter((o) => o.when && now - new Date(o.when) <= days * 86400_000);
  const prev = orders.filter((o) => o.when && now - new Date(o.when) > days * 86400_000 && now - new Date(o.when) <= 2 * days * 86400_000);
  const last90 = orders.filter((o) => o.when && now - new Date(o.when) <= 90 * 86400_000);
  const units = (list) => list.reduce((s, o) => s + o.items.reduce((n, i) => n + i.qty, 0), 0);

  // --- set-up problems first: these stop sales or lose orders ---
  if (!health.payments) add("urgent", "Customers can't pay yet", "Stripe isn't connected, so the cart shows \"Checkout is unavailable\". Add STRIPE_SECRET_KEY on Vercel and redeploy.");
  else {
    if (health.testMode) add("warn", "Checkout is in test mode", "Payments go through Stripe's test system: real cards are declined and no money arrives. Swap in the live secret key (sk_live_…) and a live webhook when you're ready to sell.");
    if (!health.webhook) add("urgent", "Paid orders won't be recorded", "STRIPE_WEBHOOK_SECRET is missing. Customers can pay, but orders won't reach Web Orders and stock won't be taken off.");
    if (!health.gst) add("tip", "Receipts don't show GST", "Add STRIPE_GST_RATE_ID (a 10% inclusive tax rate in Stripe) so Stripe receipts work as tax invoices.");
  }

  // --- orders that need a human ---
  const broken = orders.filter((o) => /fail|oversold/i.test(`${o.stock} ${o.notes}`));
  if (broken.length) add("urgent", `${plural(broken.length, "order")} need${broken.length === 1 ? "s" : ""} a stock check`, "The stock update failed or the last pair was sold twice. Open Orders, check the sheet by hand, and refund if a size isn't there.", "orders");

  // --- sales trend (only with enough orders to mean something) ---
  if (!inRange.length && orders.length) add("warn", `No web sales in the last ${plural(days, "day")}`, "Worth checking the shop still checks out properly, and whether any ads or posts ran in this period.");
  if (prev.length >= 5 && inRange.length) {
    const r = inRange.reduce((s, o) => s + o.total, 0), p = prev.reduce((s, o) => s + o.total, 0);
    if (p > 0 && r < p * 0.7) add("warn", `Revenue is down ${Math.round((1 - r / p) * 100)}% on the previous ${plural(days, "day")}`, `${aud(r)} vs ${aud(p)}. Check what changed: stock gaps, prices, or marketing that stopped.`);
    if (p > 0 && r > p * 1.3) add("ok", `Revenue is up ${Math.round((r / p - 1) * 100)}% on the previous ${plural(days, "day")}`, `${aud(r)} vs ${aud(p)}. Note what drove it so you can repeat it.`);
  }

  // --- stock ---
  const soldOut = rows.filter((r) => r.live && r.total === 0);
  if (soldOut.length) add("warn", `${plural(soldOut.length, "colourway")} sold out on the site`, `${soldOut.slice(0, 4).map((r) => r.label).join(", ")}${soldOut.length > 4 ? ` and ${soldOut.length - 4} more` : ""}. Restock, or hide them in Products so customers don't land on a dead end.`, "inventory");

  // fast sellers running low: days of stock left at the current pace
  const urgentRestock = [];
  for (const r of rows) {
    if (!r.sold || r.total === 0) continue;
    const perDay = r.sold / days, cover = r.total / perDay;
    if (r.sold >= 2 && (cover < 21 || r.total <= 2)) urgentRestock.push({ r, cover });
  }
  urgentRestock.sort((a, b) => a.cover - b.cover).slice(0, 3).forEach(({ r, cover }) =>
    add(cover < 10 ? "urgent" : "warn", `Reorder ${r.label}`, `Sold ${plural(r.sold, "pair")} in ${plural(days, "day")} with ${r.total} left: about ${Math.max(1, Math.round(cover))} days of stock at this pace.`, "inventory"));

  // sizes that are missing across the range
  const sized = rows.filter((r) => r.sized && r.live);
  if (sized.length >= 4) {
    const gaps = SIZES.map((s) => { const made = sized.filter((r) => rangeOf(r).includes(s)); return { s, of: made.length, n: made.filter((r) => !r.sizes[s]).length }; })
      .filter((g) => g.of >= 4 && g.n / g.of >= 0.3).sort((a, b) => b.n - a.n).slice(0, 2);
    for (const g of gaps) add("tip", `EU ${g.s} is missing in ${g.n} of ${g.of} colourways`, `Customers in EU ${g.s} see "sold out" on ${Math.round((g.n / g.of) * 100)}% of the range. Consider it in the next order from Nepal.`, "inventory");
  }

  // what sells vs what's on the shelf, by size (needs a real sample)
  const sold = units(inRange);
  if (sold >= 10) {
    const stock = sized.reduce((s, r) => s + SIZES.reduce((n, z) => n + (r.sizes[z] || 0), 0), 0) || 1;
    for (const s of SIZES) {
      const soldShare = inRange.reduce((n, o) => n + o.items.filter((i) => i.size === s).reduce((m, i) => m + i.qty, 0), 0) / sold;
      const stockShare = sized.reduce((n, r) => n + (r.sizes[s] || 0), 0) / stock;
      if (soldShare - stockShare >= 0.1) add("tip", `EU ${s} sells faster than you stock it`, `${Math.round(soldShare * 100)}% of pairs sold vs ${Math.round(stockShare * 100)}% of stock. Order more of this size next time.`);
    }
  }

  // slow stock (only once the shop has a real sales history)
  if (last90.length >= 5) {
    const slow = rows.filter((r) => r.live && r.total >= 6 && !r.soldAll90).sort((a, b) => b.total - a.total);
    if (slow.length) add("tip", `${plural(slow.length, "colourway")} with no sales in 90 days`, `${slow.slice(0, 3).map((r) => `${r.label} (${r.total})`).join(", ")}${slow.length > 3 ? "…" : ""}. Try featuring them in a post, a bundle, or a small sale price.`, "products");
  }

  // free shipping line vs what people actually spend
  if (inRange.length >= 5 && freeOver) {
    const aov = inRange.reduce((s, o) => s + o.total, 0) / inRange.length;
    if (aov >= freeOver * 0.75 && aov < freeOver) add("tip", "Most baskets stop just short of free shipping", `Average order is ${aud(aov)} against a ${aud(freeOver)} free-shipping line. Suggesting socks/care products at checkout, or moving the line, could lift orders.`);
  }

  const rank = { urgent: 0, warn: 1, tip: 2, ok: 3 };
  out.sort((a, b) => rank[a.level] - rank[b.level]);
  if (!out.some((i) => i.level !== "ok" && i.level !== "tip")) out.unshift({ level: "ok", title: "Nothing urgent", detail: "Payments, order logging and stock all look fine for this period.", view: null });
  return out.slice(0, 9);
}
