// POST /api/promo { code, items } -> { code, type, value, minSpend }. The cart's "Apply" button. Checkout checks it again.
import { priceCart } from "../lib/cart-logic.js";
import { liveProducts } from "../lib/catalog-live.js";
import { checkPromo } from "../lib/promo-codes.js";
import { tooManyTries, noteTry } from "../lib/auth.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

export async function POST(request) {
  let b; try { b = await request.json(); } catch { return json({ error: "Invalid request." }, 400); }
  const key = "promo:" + (request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "?");
  if (tooManyTries(key, 20)) return json({ error: "Too many tries. Please wait 15 minutes." }, 429);   // stops people guessing codes
  noteTry(key);
  try {
    const cart = priceCart(b?.items, await liveProducts());
    if (cart.errors.length) return json({ error: cart.errors[0] }, 400);
    const { promo, error } = await checkPromo(b.code, cart.subtotal);
    if (error) return json({ error }, 400);
    return json({ code: promo.code, type: promo.type, value: promo.value, minSpend: promo.minSpend });
  } catch (e) {
    console.error("promo check failed", e);
    return json({ error: "We couldn't check that code just now. Please try again." }, 502);
  }
}
export function GET() { return json({ error: "Use POST" }, 405); }
