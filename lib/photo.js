// Product photo clean-up for colour photos that aren't hand-made cut-outs (e.g. the gallery photos from
// theyolobrand.com). Makes them sit like the cut-outs on the product page:
//   1. evens out the studio background to pure white (so mix-blend-mode: multiply makes it vanish),
//   2. trims the empty space around the shoe, then adds a small even margin,
//   3. resizes and re-encodes as WebP.
// Uses sharp when it's installed (an optional dependency). Without it, tidyPhoto() returns null and
// api/photo.js sends the original photo instead, so the site still works.

let sharpLib;
export async function loadSharp() {
  if (sharpLib === undefined) {
    try { sharpLib = (await import("sharp")).default; } catch { sharpLib = null; }
  }
  return sharpLib;
}

// Hosts we're willing to fetch from (no open proxy)
export const PHOTO_HOSTS = ["cdn2.blanxer.com", "theyolobrand.com", "www.theyolobrand.com"];
export function allowedPhotoUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === "https:" && PHOTO_HOSTS.includes(url.hostname) && !url.username && !url.password;
  } catch { return false; }
}

// Median of the pixels along the image's outer edge = the background colour
function borderColour(data, w, h, ch) {
  const r = [], g = [], b = [];
  const take = (x, y) => { const i = (y * w + x) * ch; r.push(data[i]); g.push(data[i + 1]); b.push(data[i + 2]); };
  const step = Math.max(1, Math.floor(Math.min(w, h) / 200));
  for (let x = 0; x < w; x += step) { take(x, 0); take(x, h - 1); }
  for (let y = 0; y < h; y += step) { take(0, y); take(w - 1, y); }
  const med = (a) => a.sort((m, n) => m - n)[a.length >> 1];
  return [med(r), med(g), med(b)];
}

export async function tidyPhoto(input, { width = 1200 } = {}) {
  const sharp = await loadSharp();
  if (!sharp) return null;
  const base = sharp(input, { failOn: "none" }).rotate().flatten({ background: "#ffffff" }).removeAlpha();
  const { data, info } = await base.clone().resize({ width: 400, withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const bg = borderColour(data, info.width, info.height, info.channels);
  // Only a light background is evened out; a dark or busy one is left alone (just resized)
  const light = bg.every((v) => v >= 200);
  let img = base;
  if (light) {
    const gain = bg.map((v) => Math.min(1.25, 255 / Math.max(v, 1)));
    // Push the background to white; anything within ~6 levels of it becomes white too
    img = sharp(await img.linear(gain, [0, 0, 0]).toBuffer(), { failOn: "none" });
    img = sharp(await img.trim({ background: "#ffffff", threshold: 14 }).toBuffer(), { failOn: "none" });
    const meta = await img.metadata();
    const pad = Math.round(Math.max(meta.width, meta.height) * 0.06);
    img = img.extend({ top: pad, bottom: pad, left: pad, right: pad, background: "#ffffff" });
  }
  return img.resize({ width, height: width, fit: "inside", withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
}
