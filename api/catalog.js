// GET /api/catalog -> the products the shop sells right now (built-in list + admin edits, hidden ones removed,
// each with its promotion price) and the public promotion settings (sale name, landing-page shoe).
// Pages load lib/catalog.js first for an instant render, then swap in this list (see lib/live-catalog.js).
import { allProducts } from "../lib/catalog-live.js";
import { promotionsFor, publicPromotions } from "../lib/promotions.js";

export async function GET() {
  const all = await allProducts();
  const promo = publicPromotions(await promotionsFor(all));
  const products = all.filter((p) => !p.hidden).map(({ _row, hidden, ...p }) => p);
  return new Response(JSON.stringify({ products, promo }), {
    headers: { "Content-Type": "application/json", "Cache-Control": "public, s-maxage=30, stale-while-revalidate=300" }
  });
}
