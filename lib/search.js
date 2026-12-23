// Product search used by the header search and the shop page (runs in the browser; tested in tests/search.test.js).
// Every word typed has to match the start of a word in the shoe's name, category or colours,
// so "brown loafers", "chelsea" and "patent" all work while the customer is still typing.
const EXTRA = { women: "womens ladies female", unisex: "women men", formals: "formal dress office", loafers: "slip on", sneakers: "casual trainers", boots: "boot" };
const IGNORE = new Set(["shoe", "in", "for", "the", "and", "yolo"]);
const stem = (w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const words = (s) => String(s || "").toLowerCase().replace(/\bgray\b/g, "grey").split(/[^a-z0-9]+/).filter(Boolean).map(stem);

export const queryWords = (q) => words(q).filter((w) => !IGNORE.has(w));

export function searchProducts(products, q) {
  const want = queryWords(q);
  if (!want.length) return products.slice();
  const scored = [];
  products.forEach((p, i) => {
    const name = words(p.name);
    const rest = [...words(p.category), ...words(EXTRA[p.category]), ...words(p.section), ...words(EXTRA[p.section]),
      ...(p.colourways || []).flatMap((c) => [...words(c.name), ...words(c.base)]), ...(p.variants || []).flatMap(words)];
    const inName = want.filter((w) => name.some((n) => n.startsWith(w))).length;
    if (want.every((w) => name.some((n) => n.startsWith(w)) || rest.some((r) => r.startsWith(w)))) scored.push({ p, i, inName });
  });
  return scored.sort((a, b) => b.inName - a.inName || a.i - b.i).map((s) => s.p);
}

// The colour typed in a search ("brown" in "brown loafers"), so results can show that colour's photo
export function colourInQuery(products, q) {
  const want = queryWords(q);
  const bases = new Set(products.flatMap((p) => (p.colourways || []).map((c) => c.base)));
  return [...bases].find((b) => want.includes(stem(String(b).toLowerCase()))) || null;
}
