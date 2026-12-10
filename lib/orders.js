// Order numbers, tracking statuses and the customer's tracking link.
import crypto from "node:crypto";

export const STATUSES = ["Processing", "Packed", "Shipped", "Out for delivery", "Delivered", "Cancelled"];
export const CARRIERS = ["Australia Post", "StarTrack", "Sendle", "Aramex", "CouriersPlease", "Other"];

// Short, unique order number from the Stripe session id (no counter to race on): cs_live_…a1b2c3 -> YOLO-A1B2C3
export const orderNo = (session) => "YOLO-" + String(session || "").replace(/[^a-z0-9]/gi, "").slice(-6).toUpperCase();

// Key in the tracking link, so the emailed link opens the order without typing the email again
export function trackKey(no) {
  const secret = process.env.SESSION_SECRET || "";
  return crypto.createHmac("sha256", secret).update("track:" + no).digest("base64url").slice(0, 16);
}
export function validKey(no, key) {
  const want = Buffer.from(trackKey(no)), got = Buffer.from(String(key || ""));
  return Boolean(process.env.SESSION_SECRET) && want.length === got.length && crypto.timingSafeEqual(want, got);
}
export const siteUrl = () => (process.env.SITE_URL || "https://theyolobrand.com.au").replace(/\/$/, "");
export const trackLink = (no) => `${siteUrl()}/track?o=${encodeURIComponent(no)}&k=${trackKey(no)}`;

export function carrierLink(carrier, number) {
  if (!number) return null;
  if (carrier === "Australia Post") return `https://auspost.com.au/track/${encodeURIComponent(number)}`;
  return null;
}

// A Web Orders row as the customer may see it: no address, phone or full email
export function publicOrder(o) {
  const no = String(o["Order no."] || orderNo(o["Stripe session"]));
  const status = String(o.Status || "Processing");
  const tracking = String(o["Tracking no."] || "");
  return {
    orderNo: no, date: String(o["Date (Sydney)"] || ""), status, step: STATUSES.indexOf(status),
    carrier: String(o.Carrier || ""), tracking, trackingUrl: carrierLink(String(o.Carrier || ""), tracking),
    updated: String(o["Status updated"] || ""), items: String(o.Items || "").split(/;\s*/).filter(Boolean),
    total: Number(o["Total (AUD)"]) || 0, firstName: String(o.Name || "").split(" ")[0]
  };
}
