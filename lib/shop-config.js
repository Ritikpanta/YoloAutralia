// Shop rules shared by the website and the checkout server. Edit here, commit, Vercel redeploys.
// The server always re-calculates prices and shipping from this file and the catalogue,
// so nothing a customer changes in their browser can alter what they pay.
export const SHOP = {
  currency: "aud",
  // All prices include GST.
  gstInclusive: true,

  shipping: {
    flatRate: 12,          // A$ per order. TODO: confirm with Ritik.
    freeOver: 150,         // A$ cart subtotal at or above which shipping is free. TODO: confirm.
    label: "Standard shipping (Australia)",
    freeLabel: "Free shipping (Australia)",
    countries: ["AU"]
  },

  // Sale prices (AUD incl. GST) by product slug. null = no sale. Checkout charges these.
  // e.g. "atlas-chelseaboots": 79
  sales: {
    "atlas-chelseaboots": null
    // Live sale prices are set in Admin → Promotions (Website Settings tab); updated 10 Dec 2026 to Jagat's prices.
  },

  // Default sale by category, used until a sale is saved in Admin → Promotions (which then takes over).
  // A product's own sale price (admin product editor or `sales` above) is used instead when it is lower.
  saleEvent: {
    active: true,
    name: "End of Year Sale",
    prices: { loafers: 60, formals: 60, sneakers: 60 },
    // Per-shoe prices win over the category ones. Keep in step with Admin → Promotions (10 Dec 2026), so the
    // site charges the same if it briefly can't reach the Google Sheet.
    items: {"axel-penny":  65, "eden":  65, "volt":  65, "retro-vegan":  65, "eton":  65, "vegan-penny-loafer":  65, "monarch-loafers":  65, "duke":  65, "polo-horsebit-loafers":  65, "hampton":  65, "pattern-penny":  65, "turbo":  65, "odin":  65, "monaco":  60, "summerset":  60, "heritage":  60, "amber":  60, "capri":  60, "monks":  60, "series-006":  60, "series-003":  50, "series-001":  50, "series-002":  50, "series-005":  50, "vista":  65, "essential-vegan":  50, "atlas-chelseaboots":  70, "zane-zipper-boot":  70, "builder-boots":  75, "hawk":  75, "falcon-boots":  75, "vikings":  75, "glock-chelsea-boot":  70, "chunky-chelsea-boot":  70}
  },

  maxQtyPerLine: 5,
  // Show "Only N left" on the shop and product pages once live stock is at or below this many pairs.
  lowStockAt: 5,
  maxCartLines: 20,

  // Google Sheet that holds stock. Tab and header names must match the sheet.
  stockSheet: {
    id: "1srQaCTyp6SH-5zlWQ-MymbaqFsboR3LnzePDO7RnlfI",
    tab: "Master Inventory",
    ordersTab: "Web Orders"
  }
};

export function shippingFor(subtotal) {
  const s = SHOP.shipping;
  return subtotal >= s.freeOver ? 0 : s.flatRate;
}

// Price a customer pays for a product (sale price if one is set and lower). A sale price saved in the
// admin (product.sale) wins over the one in this file.
// The store-wide sale (saleEvent) applies by category; the lowest valid price wins.
export function priceOf(product) {
  // `promo` is set from Admin → Promotions (lib/promotions.js); saleEvent is only the fallback
  // for the built-in catalogue before the live one has loaded.
  const ev = SHOP.saleEvent;
  const promo = "promo" in product ? product.promo : (ev?.active ? ev.items?.[product.slug] ?? ev.prices?.[product.category] : null);
  const candidates = [product.sale ?? SHOP.sales?.[product.slug], promo].map(Number).filter((n) => n > 0 && n < product.price);
  return candidates.length ? Math.min(...candidates) : product.price;
}

// Every EU size that can have a column in Master Inventory (women's 35 to 39, men's 39 to 43).
export const ALL_SIZES = [35, 36, 37, 38, 39, 40, 41, 42, 43];

// EU sizes a shoe is made in: the colour's own range, else the product's, else the men's range.
export function sizesFor(product, colour) {
  const [from, to] = colour?.sizeRange || product?.sizeRange || [39, 43];
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}

if (typeof window !== "undefined") { window.YOLO_SIZES_FOR = sizesFor; window.YOLO_SHOP = SHOP; window.YOLO_SHIPPING_FOR = shippingFor; window.YOLO_PRICE_OF = priceOf; }
export default SHOP;
