# YOLO Australia — online store

A static storefront with a few serverless functions, built for Vercel. It has no dependencies and no build step.

- **Pages:** `index.html`, `shop.html`, `product.html`, `contact.html`, `success.html`
- **3D:** `assets/js/hero3d.js` (boots walking continuously on a moving floor) and `assets/js/shop3d.js` (turntable).
- **Try on:** `/try-on` shows a 3D model (`assets/js/walker3d.js`). The models in `assets/models/walker/` are rebuilt by `tools/tryon/` (see its README): women's and men's bodies with real height and weight morph targets, casual (hoodie and joggers) or formal (shirt and trousers) outfits modelled as separate garments, a natural idle and a heel-to-toe walk, and studio lighting. Shoes come from `assets/models/shoes/manifest.json`, keyed by product slug. No product has a 3D scan yet, so the model wears a plain studio sample that's labelled as not for sale, and each product shows as "Photo only" until its scan is added. Every product page and `/try-on` also have the size finder (`assets/js/tryon.js` + `assets/js/sizefit.js`): height, weight and foot length → EU size, with a to-scale drawing of the foot in the shoe, and on `/try-on` a camera overlay. Nothing is uploaded. three.js 0.170 from jsDelivr.
- **Accounts:** `/account` lets customers create an account (email + password, or Continue with Google), see their orders and save their details. Stored in a **Customers** tab (passwords hashed with scrypt).
- **Admin:** `/yolo-admin` (not linked anywhere, not indexed). Google sign-in only, for emails in `ADMIN_EMAILS`. Overview (revenue, orders, best sellers, sizes, stock gaps), orders, inventory editing (writes Master Inventory), product editing (name, prices, sale price, description, photos, colours, hide/show, add new) saved to a **Website Products** tab, customers, and an activity log (**Admin Log** tab).
- **Cart:** stored in the shopper's browser. The checkout server re-prices everything, so prices can't be tampered with.
- **API (`/api`):**
  - `checkout`: checks live stock in the Google Sheet, then opens a Stripe Checkout session.
  - `stock`: returns live sizes for the product page.
  - `stripe-webhook`: after payment, logs the order to a **Web Orders** tab and deducts the sold pairs from **Master Inventory**. Stripe retries the webhook, so it checks the log first and never deducts an order twice.
- **Data:** `lib/catalog.js` (generated) and `lib/shop-config.js`. Shipping, sale prices and limits live in `lib/shop-config.js`.

## Go-live checklist

### 1. Deploy
Import the GitHub repo into Vercel. Choose Framework **Other** and leave the build command empty.

### 2. Stripe (payments)
1. In the Stripe Dashboard, go to **Developers → API keys** and copy the **Secret key**. Use the test key (`sk_test_…`) first.
2. In Vercel, go to **Settings → Environment Variables** and add `STRIPE_SECRET_KEY`.
3. In Stripe, go to **Developers → Webhooks → Add endpoint**.
   - URL: `https://<your-domain>/api/stripe-webhook`
   - Events: `checkout.session.completed` and `checkout.session.async_payment_succeeded`
   - Copy the **Signing secret** into Vercel as `STRIPE_WEBHOOK_SECRET`.
4. GST on receipts: in Stripe, go to **Product catalog → Tax rates** and create **GST 10%, Australia, Inclusive**. Copy its ID (`txr_…`) into Vercel as `STRIPE_GST_RATE_ID`. Also add your ABN under **Settings → Business → Public details** so invoices count as tax invoices.
5. Payment methods: check that Cards, Apple Pay and Google Pay are on under **Settings → Payment methods**.
6. Optional: set `SITE_URL` (e.g. `https://yolo.com.au`) so Stripe returns customers to your main domain.

### 3. Google Sheet (live stock)
1. In Google Cloud Console, create a project, enable **Google Sheets API**, and create a **Service account**. Go to **Keys → Add key → JSON**.
2. Paste the whole JSON file into Vercel as `GOOGLE_SERVICE_ACCOUNT_JSON`.
3. Share **Yolo_StockRecord** with the service account's email (`…@….iam.gserviceaccount.com`) as **Editor**.
4. Keep the **Master Inventory** headers as they are: `Model`, `Colourway`, `39`…`43`, `Bulk`. The site matches rows by Model + Colourway, so a renamed row stops being sold. The Total and Stock Value formulas keep working.
5. The first paid order creates a **Web Orders** tab with each order's customer, address, items and total.

Without these variables, the site still works for browsing, and checkout uses the stock snapshot in `lib/catalog.js`.

### 4. Accounts and admin
1. Generate a long random secret (e.g. run `openssl rand -base64 48` in Terminal) and add it to Vercel as `SESSION_SECRET`.
2. In Google Cloud Console (the same project as the service account): **APIs & Services → OAuth consent screen**, set it up as External with your app name and support email. Then **Credentials → Create credentials → OAuth client ID → Web application**. Under **Authorized JavaScript origins** add your site address (e.g. `https://yolo.com.au`) and any Vercel address you sign in from. Copy the **Client ID** into Vercel as `GOOGLE_CLIENT_ID`.
3. Add `ADMIN_EMAILS` to Vercel: the Google accounts allowed into the admin, separated by commas. Removing an email locks that person out straight away.
4. Redeploy, open `/yolo-admin` and sign in. The Customers, Website Products and Admin Log tabs are created in Yolo_StockRecord the first time they're needed.

Without these variables the shop works as before: `/account` says accounts are coming soon and the admin won't let anyone in.

### 5. Test, then go live
Redeploy after adding the variables. Buy with Stripe's test card `4242 4242 4242 4242` (any future date, any CVC). Check the Web Orders tab, the stock deduction and the Stripe receipt. Then swap in the live keys and a live webhook.

## Hosting on Hostinger (Node.js web app)

The site runs on Hostinger's Node.js hosting (Unlimited/Business web hosting) with `server.js`, which does what
Vercel did: clean page addresses, the headers in `vercel.json`, and the `/api/*` functions. Nothing to install.

1. hPanel → **Websites → Add website → Node.js Apps → Import Git repository** → connect GitHub →
   `Ritikpanta/YoloAutralia`, branch `main`.
2. Build settings: framework **Other / Express**, Node **22**, install command `npm install`, build command
   *(empty)*, start command `npm start`, entry file `server.js`, output directory *(empty)*.
3. **Environment variables** (copy the values from Vercel → Project → Settings → Environment Variables):
   `GOOGLE_SERVICE_ACCOUNT_JSON`, `STOCK_SHEET_ID`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`,
   `STRIPE_GST_RATE_ID`, `SESSION_SECRET`, `GOOGLE_CLIENT_ID`, `ADMIN_EMAILS`, and `SITE_URL`
   (`https://theyolobrand.com.au`).
4. Deploy, then test on the temporary Hostinger address first: pages, product stock, add to cart, admin sign-in
   (add the temporary address as an authorised JavaScript origin on the Google OAuth client first).
5. Switch the domain (GoDaddy → DNS): point `theyolobrand.com.au` and `www` to the A/CNAME records hPanel shows
   for the site. Keep Vercel running until the domain has moved, then remove the domain from Vercel.
6. After the switch: the Stripe webhook address stays `https://theyolobrand.com.au/api/stripe-webhook`; check one
   test order arrives in the Orders tab.

Run it locally: `npm start` (port 3000, or `PORT=8080 npm start`).

## Order emails, texts and tracking
After payment the webhook gives each order a number (YOLO-XXXXXX from the Stripe session), writes it to Web Orders
(columns Order no., Status, Carrier, Tracking no., Status updated), emails the customer and texts the owners.
Admin → Orders sets the status/carrier/tracking number; saving emails the customer. Customers track at /track
(order number + email, or the link in their email). Settings on Hostinger (each one is optional; without it that
message is skipped):
- `GMAIL_APP_PASSWORD`: a Google "app password" for yoloaustralia25@gmail.com (`GMAIL_USER` to send from another Gmail).
- `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM` (the Twilio number), `ORDER_ALERT_PHONES` (comma-separated, +61…).

## Everyday edits
- **Shipping:** change `shipping.flatRate` and `shipping.freeOver` in `lib/shop-config.js`.
- **Sale price:** set it in `lib/shop-config.js` → `sales`, e.g. `"atlas-chelseaboots": 79`. The site and checkout both use it.
- **Homepage best seller:** Admin → Promotions → landing-page shoe (`assets/js/config.js` → `offer.slug` is only the fallback).
  The walking shoe always follows that choice and the product's current name/price. It walks heel-to-toe when the
  product has a single-shoe side photo (`cutoutSide` in `lib/catalog.js`, files `assets/img/products/<slug>-side.webp`);
  otherwise it shows the pair photo. Side photos exist for Atlas, Zane, Builder, Axel and all sneakers. To add one,
  mark the front and back shoe in `tools/hero/side_seeds.json` and run `python3 tools/hero/make_side_cutouts.py <slug> --preview`.
- **Promo codes:** Admin → Promo codes. They're kept in Stripe as promotion codes (`lib/promo-codes.js`), so Stripe enforces the end date, uses and minimum spend. Customers type them in the cart (`api/promo.js`) or on Stripe's payment page. `STRIPE_SECRET_KEY` needs write access to Coupons and Promotion Codes if it's a restricted key.
- **Search:** `lib/search.js` matches the shoe's name, category and colours. Used by the header search and the shop page (`/shop?q=brown+loafers`).
- **Sitemap:** `sitemap.xml` lists the product pages. After adding or removing a product, regenerate it (ask Claude) so Google finds it.
- **Products:** regenerate `lib/catalog.js` with `scripts/build_data.py` (ask Claude), or edit it carefully. Each colourway's `sheet` must match a Master Inventory row.

## Stock commands (admin → Inventory)
The dark **# stock** box at the top of Inventory takes one-line commands, Discord style, and saves straight to Master Inventory (every change is in the Activity log). Click **i** for the full list.
- `/add 3 axel brown 42` · `/add 2 polo patent black 40 41 42` · `/add axel brown 40x2 41x3` · `/add 5 vista bulk` · `/add 4 duke black 42 @75`
- `/sell odin matte brown 41` (or `/remove`) · `/set 4 monaco black 42` · `/rate 75 axel brown` (Retail (AUD) column)
- `/new Duke / Patent Tan 40x2 41 @70` adds a row (copies formats and formulas from the row above) · `/check axel` · `/low` · `/undo`

Parsing lives in `lib/stock-command.js` (tested in `tests/stock-command.test.js`); the server applies changes to the sheet's current numbers (`api/admin.js`, `a=stock-cmd`), so a web sale in between is never overwritten.

## Known limits
- Stock is checked when checkout opens and deducted after payment. Two people buying the last pair within the same minute can still oversell; the Web Orders tab marks it `OVERSOLD` so you can refund one.
- Product gallery photos (after the first) load from theyolobrand.com. Main photos are hosted here with backgrounds removed.
- Admin photo fields take links; there's no photo upload yet (that needs file storage such as Vercel Blob).
- No password-reset email yet (that needs an email service). Customers who forget a password message you, or use Continue with Google.
- Admin edits and accounts live in the Google Sheet. That's fine for a small shop; at thousands of customers or several edits a second, move them to a database.

Tests: `npm test` runs offline tests of checkout, stock, the webhook, customer accounts and the admin API, with Stripe and Google mocked.
