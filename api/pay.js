// GET /api/pay?o=YOLO-ABC123 -> Stripe's payment page for what's still owed on an order (e.g. a swap to a dearer shoe).
// The amount comes from the "Balance due (AUD)" column of the Web Orders tab, never from the link.
import { SHOP } from "../lib/shop-config.js";
import { stripe } from "../lib/stripe.js";
import { findOrder } from "../lib/sheets.js";
import { siteUrl } from "../lib/orders.js";
import { tooManyTries, noteTry } from "../lib/auth.js";

const go = (url) => new Response(null, { status: 303, headers: { Location: url, "Cache-Control": "no-store" } });

export async function GET(request) {
  const ip = "pay:" + (request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "?");
  if (tooManyTries(ip, 20)) return new Response("Too many tries. Please wait 15 minutes.", { status: 429 });
  noteTry(ip);
  const no = String(new URL(request.url).searchParams.get("o") || "").trim().toUpperCase();
  try {
    const o = await findOrder(no);
    const cents = Math.round(Number(o?.["Balance due (AUD)"]) * 100);
    if (!(cents > 0) || o.Status === "Cancelled") return go(`${siteUrl()}/track`);     // nothing owed (or already paid)
    const gst = process.env.STRIPE_GST_RATE_ID;
    const metadata = { source: "yolo-au-web", balanceFor: no };
    const session = await stripe("checkout/sessions", {
      mode: "payment", currency: SHOP.currency,
      success_url: `${siteUrl()}/success?session_id={CHECKOUT_SESSION_ID}`, cancel_url: siteUrl(),
      line_items: [{ quantity: 1, price_data: { currency: SHOP.currency, unit_amount: cents, tax_behavior: "inclusive", product_data: { name: `Balance for order ${no}` } }, ...(gst ? { tax_rates: [gst] } : {}) }],
      invoice_creation: { enabled: true }, metadata, payment_intent_data: { metadata }
    });
    return go(session.url);
  } catch (e) {
    console.error("balance payment failed", no, e);
    return new Response("We couldn't open the payment page just now. Please try again in a minute, or reply to our email.", { status: 502 });
  }
}
