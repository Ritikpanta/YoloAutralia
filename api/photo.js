// GET /api/photo?u=<https photo link>&w=<px>  ->  the photo trimmed and evened out to sit like a cut-out
// (see lib/photo.js). Only fetches from the hosts in PHOTO_HOSTS. If the clean-up isn't available or fails,
// it redirects to the original photo, so the page always shows something.
import { tidyPhoto, allowedPhotoUrl } from "../lib/photo.js";

const WIDTHS = [160, 600, 1200];
const MAX_BYTES = 15 * 1024 * 1024;
const cache = new Map();           // key -> Buffer, most recently used last
const MAX_CACHE = 120;
const working = new Map();         // key -> Promise<Buffer|null> while a photo is being made

const remember = (key, buf) => {
  cache.delete(key); cache.set(key, buf);
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
};
const image = (buf) => new Response(buf, { status: 200, headers: { "Content-Type": "image/webp", "Cache-Control": "public, max-age=31536000, immutable" } });
const original = (u) => new Response(null, { status: 302, headers: { Location: u, "Cache-Control": "public, max-age=300" } });

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  const u = params.get("u") || "";
  if (!allowedPhotoUrl(u)) return new Response(JSON.stringify({ error: "Photo link not allowed" }), { status: 400, headers: { "Content-Type": "application/json" } });
  const want = Number(params.get("w")) || 1200;
  const width = WIDTHS.find((w) => w >= want) || WIDTHS[WIDTHS.length - 1];
  const key = width + " " + u;
  if (cache.has(key)) { const b = cache.get(key); remember(key, b); return image(b); }
  // Visitors asking for the same new photo at once share one download and clean-up
  if (!working.has(key)) working.set(key, tidy(u, width).finally(() => working.delete(key)));
  const out = await working.get(key);
  if (!out) return original(u);
  remember(key, out);
  return image(out);
}

async function tidy(u, width) {
  try {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 10_000);
    const res = await fetch(u, { signal: ctl.signal, redirect: "error" }); clearTimeout(t);
    if (!res.ok || !/^image\//.test(res.headers.get("content-type") || "")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length > MAX_BYTES) return null;
    return await tidyPhoto(buf, { width });
  } catch (e) {
    console.error("photo clean-up failed", u, e.message);
    return null;
  }
}
