// Customer emails (Gmail) and new-order texts to the owners (Twilio).
// Each is skipped quietly when its settings aren't there, and never throws: an order must not fail
// because an email or text did.
//   GMAIL_USER (default yoloaustralia25@gmail.com), GMAIL_APP_PASSWORD
//   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM, ORDER_ALERT_PHONES (comma-separated, +61…)
import nodemailer from "nodemailer";
import { trackLink, siteUrl } from "./orders.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const aud = (n) => "A$" + Number(n || 0).toFixed(2);
let transport;

export async function sendEmail({ to, subject, text, html }) {
  const user = process.env.GMAIL_USER || "yoloaustralia25@gmail.com", pass = process.env.GMAIL_APP_PASSWORD;
  if (!pass || !to) return false;
  try {
    transport ||= nodemailer.createTransport({ service: "gmail", auth: { user, pass }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000 });
    await transport.sendMail({ from: `YOLO Australia <${user}>`, replyTo: user, to, subject, text, html });
    return true;
  } catch (e) { console.error("email failed", to, e.message); return false; }
}

export async function sendTexts(body) {
  const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM;
  const to = String(process.env.ORDER_ALERT_PHONES || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!sid || !token || !from || !to.length) return 0;
  const auth = "Basic " + Buffer.from(`${sid}:${token}`).toString("base64");
  const sent = await Promise.all(to.map(async (n) => {
    try {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
        method: "POST", headers: { Authorization: auth, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ To: n, From: from, Body: body.slice(0, 600) })
      });
      if (!res.ok) console.error("text failed", n, res.status, (await res.text()).slice(0, 200));
      return res.ok;
    } catch (e) { console.error("text failed", n, e.message); return false; }
  }));
  return sent.filter(Boolean).length;
}

// ---- messages ----
function layout(title, bodyHtml, no) {
  return `<!doctype html><html><body style="margin:0;background:#f4f4f4;font-family:Helvetica,Arial,sans-serif;color:#0b0b0b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px">
<tr><td style="padding:28px 28px 0"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td style="background:#0b0b0b;color:#fff;font-weight:800;font-size:13px;line-height:15px;padding:7px 8px;letter-spacing:2px">YO<br>LO</td>
<td style="padding-left:12px;letter-spacing:6px;font-size:12px">AUSTRALIA</td></tr></table></td></tr>
<tr><td style="padding:24px 28px 8px"><h1 style="margin:0;font-size:26px;line-height:1.15;text-transform:uppercase">${esc(title)}</h1></td></tr>
<tr><td style="padding:0 28px 8px;font-size:15px;line-height:1.55">${bodyHtml}</td></tr>
<tr><td style="padding:8px 28px 28px"><a href="${esc(trackLink(no))}" style="display:inline-block;background:#0b0b0b;color:#fff;text-decoration:none;font-weight:700;padding:13px 26px;border-radius:999px;margin:0 8px 10px 0">Track your order</a>
<a href="${esc(siteUrl())}" style="display:inline-block;background:#fff;color:#0b0b0b;border:2px solid #0b0b0b;text-decoration:none;font-weight:700;padding:11px 24px;border-radius:999px">Visit our website</a></td></tr>
<tr><td style="padding:16px 28px 28px;border-top:1px solid #eee;font-size:12px;color:#777">Questions? Just reply to this email. · theyolobrand.com.au</td></tr>
</table></td></tr></table></body></html>`;
}

export function orderReceivedEmail(o) {
  const lines = o.items.map((i) => `<tr><td style="padding:6px 0;border-bottom:1px solid #eee">${esc(i)}</td></tr>`).join("");
  const html = layout("We've got your order", `<p>Hi ${esc(o.firstName || "there")},</p>
<p>Thanks for shopping with YOLO. We've received your order <b>${esc(o.orderNo)}</b> and it's now being processed. We'll email you again when it ships.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:12px 0">${lines}
<tr><td style="padding:10px 0;font-weight:700">Total paid: ${aud(o.total)}</td></tr></table>
${o.shipTo ? `<p style="color:#555">Shipping to: ${esc(o.shipTo)}</p>` : ""}`, o.orderNo);
  const text = `Hi ${o.firstName || "there"},\n\nThanks for shopping with YOLO. We've received your order ${o.orderNo} and it's now being processed. We'll email you again when it ships.\n\n${o.items.join("\n")}\nTotal paid: ${aud(o.total)}\n${o.shipTo ? "Shipping to: " + o.shipTo + "\n" : ""}\nTrack your order: ${trackLink(o.orderNo)}\nVisit our website: ${siteUrl()}\n\nYOLO Australia`;
  return { subject: `Order ${o.orderNo} received — YOLO Australia`, html, text };
}

const STATUS_LINE = {
  Processing: "Your order is being processed.",
  Packed: "Your order is packed and ready to go out.",
  Shipped: "Your order is on its way.",
  "Out for delivery": "Your order is out for delivery today.",
  Delivered: "Your order has been delivered. Enjoy your new pair!",
  Cancelled: "Your order has been cancelled. If you didn't ask for this, please reply to this email."
};
export function statusEmail(o) {
  const track = o.tracking ? `${o.carrier ? esc(o.carrier) + " tracking number" : "Tracking number"}: <b>${esc(o.tracking)}</b>${o.trackingUrl ? ` · <a href="${esc(o.trackingUrl)}" style="color:#0b0b0b">track with ${esc(o.carrier)}</a>` : ""}` : "";
  const html = layout(o.status, `<p>Hi ${esc(o.firstName || "there")},</p><p>${esc(STATUS_LINE[o.status] || "Your order has been updated.")}</p>
<p>Order <b>${esc(o.orderNo)}</b>: ${o.items.map(esc).join(", ")}</p>${track ? `<p>${track}</p>` : ""}`, o.orderNo);
  const text = `Hi ${o.firstName || "there"},\n\n${STATUS_LINE[o.status] || "Your order has been updated."}\n\nOrder ${o.orderNo}: ${o.items.join(", ")}\n${o.tracking ? `${o.carrier || "Tracking"}: ${o.tracking}${o.trackingUrl ? " " + o.trackingUrl : ""}\n` : ""}\nTrack your order: ${trackLink(o.orderNo)}\nVisit our website: ${siteUrl()}\n\nYOLO Australia`;
  return { subject: `Order ${o.orderNo}: ${o.status} — YOLO Australia`, html, text };
}

export const newOrderText = (o, place) => `New YOLO order ${o.orderNo}, ${aud(o.total)}: ${o.items.join("; ")}${place ? ". To " + place : ""}`;
