// POST /api/checkout  { items: [{slug, colour, size, qty, note}], promo?: "CODE" }  ->  { url } (Stripe Checkout)
import { priceCart, encodeLine } from "../lib/cart-logic.js";
import { SHOP } from "../lib/shop-config.js";
import { stripe } from "../lib/stripe.js";
import { sheetsConfigured, readInventory, findRow, available } from "../lib/sheets.js";
import { liveProducts } from "../lib/catalog-live.js";
import { checkPromo } from "../lib/promo-codes.js";
import { customerFrom } from "../lib/auth.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

function siteOrigin(request) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, "");
  const u = new URL(request.url);
  return `${u.protocol}//${u.host}`;
}

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }

  const cart = priceCart(body?.items, await liveProducts());
  if (cart.errors.length) return json({ error: cart.errors[0], errors: cart.errors }, 400);

  // Live stock check against the Google Sheet
  if (sheetsConfigured()) {
    let inv;
    try { inv = await readInventory({ staleOk: true }); }
    catch (e) { console.error("stock read failed", e); return json({ error: "We couldn't check stock just now. Please try again in a minute." }, 503); }
    // add up demand per stock row/size
    const demand = new Map();
    for (const l of cart.lines) {
      const row = findRow(inv, l.ref || {});
      const key = `${row?.rowNumber}:${row && Object.values(row.sizes).some((n) => n > 0) ? l.size : "bulk"}`;
      const d = demand.get(key) || { row, size: l.size, qty: 0, name: `${l.name}${l.colour ? " (" + l.colour + ")" : ""} EU ${l.size}` };
      d.qty += l.qty; demand.set(key, d);
    }
    for (const d of demand.values()) {
      const have = available(d.row, d.size);
      if (have < d.qty) {
        return json({ error: have ? `Only ${have} left of ${d.name}. Please update your cart.` : `${d.name} has just sold out.`, soldOut: true }, 409);
      }
    }
  }

  let promo = null;
  if (body.promo) {
    let r;
    try { r = await checkPromo(body.promo, cart.subtotal); }
    catch (e) { console.error("promo check failed", e); return json({ error: "We couldn't check your promo code just now. Try again, or remove it to continue." }, 502); }
    if (r.error) return json({ error: r.error, promoInvalid: true }, 400);
    promo = r.promo;
  }

  const origin = siteOrigin(request);
  const absolute = (src) => (/^https?:/.test(src) ? src : `${origin}${src}`);
  const gst = process.env.STRIPE_GST_RATE_ID;
  const metadata = { source: "yolo-au-web", lines: String(cart.lines.length) };
  cart.lines.forEach((l, i) => { metadata[`l${i}`] = encodeLine(l); });
  if (promo) metadata.promo = promo.code;

  const params = {
    mode: "payment",
    success_url: `${origin}/success?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/shop?cart=open`,
    currency: SHOP.currency,
    line_items: cart.lines.map((l) => ({
      quantity: l.qty,
      price_data: {
        currency: SHOP.currency,
        unit_amount: Math.round(l.unit * 100),
        tax_behavior: "inclusive",
        product_data: {
          name: l.name,
          description: [l.colour, `EU ${l.size}`].filter(Boolean).join(" · "),
          images: [absolute(l.image)]
        }
      },
      ...(gst ? { tax_rates: [gst] } : {})
    })),
    shipping_address_collection: { allowed_countries: SHOP.shipping.countries },
    shipping_options: [{
      shipping_rate_data: {
        type: "fixed_amount",
        display_name: cart.shipping ? SHOP.shipping.label : SHOP.shipping.freeLabel,
        fixed_amount: { amount: Math.round(cart.shipping * 100), currency: SHOP.currency },
        tax_behavior: "inclusive"
      }
    }],
    phone_number_collection: { enabled: true },
    ...(customerFrom(request)?.email ? { customer_email: customerFrom(request).email } : {}),
    billing_address_collection: "auto",
    invoice_creation: { enabled: true },
    // Stripe takes one or the other: the code from the cart, or a box to type one on its payment page
    ...(promo ? { discounts: [{ promotion_code: promo.id }] } : { allow_promotion_codes: true }),
    metadata,
    payment_intent_data: { metadata }
  };

  try {
    const session = await stripe("checkout/sessions", params);
    return json({ url: session.url });
  } catch (e) {
    console.error("stripe session failed", e);
    return json({ error: "Checkout is unavailable right now. Please try again shortly." }, 502);
  }
}

export function GET() { return json({ error: "Use POST" }, 405); }
