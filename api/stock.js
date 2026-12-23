// GET /api/stock?slug=odin  ->  live sizes per colourway from the Google Sheet
// { live: true, colours: { "patent-tan": {39:1,40:1,...} }, any: {39:n,...}, left: { "patent-tan": 4 } or n }
// GET /api/stock?all=1     ->  pairs left per product (all colourways and sizes), for the shop's "Only N left" tags
// { live: true, totals: { "odin": 4, ... } }
import { liveProducts } from "../lib/catalog-live.js";
import { sheetsConfigured, readInventory, findRow, available } from "../lib/sheets.js";
import { sizesFor } from "../lib/shop-config.js";

const SIZES = [39, 40, 41, 42, 43];
const json = (body, status = 200, cache = "public, s-maxage=30, stale-while-revalidate=120") =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": cache } });

// pairs left in one Master Inventory row (per-size counts, or Bulk when the row has none)
function rowTotal(row) {
  if (!row) return 0;
  const sized = SIZES.reduce((n, s) => n + (row.sizes[s] > 0 ? row.sizes[s] : 0), 0);
  return sized > 0 ? sized : Math.max(0, row.bulk || 0);
}

export async function GET(request) {
  const params = new URL(request.url).searchParams;
  if (params.has("all")) {
    if (!sheetsConfigured()) return json({ live: false }, 200, "no-store");
    try {
      const [inv, products] = await Promise.all([readInventory({ maxAge: 20_000, staleOk: true }), liveProducts()]);
      const totals = {};
      for (const p of products) {
        const refs = p.colourways.length ? p.colourways.map((c) => c.sheet) : [p.sheetRow];
        totals[p.slug] = refs.reduce((n, ref) => n + rowTotal(findRow(inv, ref || {})), 0);
      }
      return json({ live: true, totals });
    } catch (e) {
      console.error("stock totals read failed", e);
      return json({ live: false }, 200, "no-store");
    }
  }
  const slug = params.get("slug");
  const p = (await liveProducts()).find((x) => x.slug === slug);
  if (!p) return json({ error: "Unknown product" }, 404, "no-store");
  if (!sheetsConfigured()) return json({ live: false }, 200, "no-store");
  try {
    const inv = await readInventory({ maxAge: 20_000, staleOk: true });
    const sizeStock = (ref, c) => { const row = findRow(inv, ref || {}); return Object.fromEntries(sizesFor(p, c).map((s) => [s, available(row, s)])); };
    const left = (ref) => rowTotal(findRow(inv, ref || {}));   // Bulk pairs show under every size, so the sizes can't be added up
    if (p.colourways.length) {
      const colours = Object.fromEntries(p.colourways.map((c) => [c.slug, sizeStock(c.sheet, c)]));
      return json({ live: true, colours, left: Object.fromEntries(p.colourways.map((c) => [c.slug, left(c.sheet)])) });
    }
    return json({ live: true, any: sizeStock(p.sheetRow), left: left(p.sheetRow) });
  } catch (e) {
    console.error("stock read failed", e);
    return json({ live: false }, 200, "no-store");
  }
}
