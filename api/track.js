// Order tracking for customers.
//   GET  /api/track?o=YOLO-ABC123&k=<key from the email link>
//   POST /api/track { order, email }   (typed in on the tracking page)
import { readOrders } from "../lib/sheets.js";
import { publicOrder, validKey, trackKey, orderNo } from "../lib/orders.js";
import { tooManyTries, noteTry, normEmail } from "../lib/auth.js";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
const NOT_FOUND = "We couldn't find that order. Check the order number (it starts with YOLO-) and the email you ordered with.";
const cleanNo = (s) => String(s || "").trim().toUpperCase().replace(/^#/, "").replace(/^(YOLO)?-?/, "YOLO-");

async function find(no) {
  const rows = (await readOrders()).filter((o) => o["Stripe session"] && !String(o["Stripe session"]).includes("(stock)"));
  return rows.find((o) => String(o["Order no."] || orderNo(o["Stripe session"])).toUpperCase() === no);
}

export async function GET(request) {
  const q = new URL(request.url).searchParams;
  const no = cleanNo(q.get("o"));
  if (!validKey(no, q.get("k"))) return json({ error: NOT_FOUND }, 404);
  try { const o = await find(no); return o ? json({ order: publicOrder(o) }) : json({ error: NOT_FOUND }, 404); }
  catch (e) { console.error("track failed", e); return json({ error: "We couldn't load your order just now. Please try again in a minute." }, 503); }
}

export async function POST(request) {
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "?";
  if (tooManyTries("trk:" + ip, 15)) return json({ error: "Too many tries. Please wait 15 minutes, or reply to your order email." }, 429);
  let b = {}; try { b = await request.json(); } catch {}
  const no = cleanNo(b.order), email = normEmail(b.email);
  if (!/^YOLO-[A-Z0-9]{4,8}$/.test(no) || !email) return json({ error: "Enter your order number and email." }, 400);
  try {
    const o = await find(no);
    if (!o || normEmail(o.Email) !== email) { noteTry("trk:" + ip); return json({ error: NOT_FOUND }, 404); }
    return json({ order: publicOrder(o), key: trackKey(no) });
  } catch (e) { console.error("track failed", e); return json({ error: "We couldn't load your order just now. Please try again in a minute." }, 503); }
}
