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
  },

  // Store-wide sale by category (AUD incl. GST). Checkout charges these. To end the sale, set active: false.
  // A product's own sale price (admin or `sales` above) is used instead when it is lower.
  saleEvent: {
    active: true,
    name: "End of Year Sale",
    prices: { loafers: 60, formals: 60, sneakers: 60 },
    // One line shown in the site banner and on the landing page.
    banner: "Loafers, formals and sneakers now A$60"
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
  const ev = SHOP.saleEvent;
  const candidates = [
    product.sale ?? SHOP.sales?.[product.slug],
    ev?.active ? ev.prices?.[product.category] : null
  ].map(Number).filter((n) => n > 0 && n < product.price);
  return candidates.length ? Math.min(...candidates) : product.price;
}

if (typeof window !== "undefined") { window.YOLO_SHOP = SHOP; window.YOLO_SHIPPING_FOR = shippingFor; window.YOLO_PRICE_OF = priceOf; }
export default SHOP;
