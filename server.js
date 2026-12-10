/* YOLO Australia web server for Node hosting (Hostinger Web Apps, or any host that runs `npm start`).
   Does what Vercel did for this repo, with Node's own modules only (nothing to install):
   - /api/<name>  -> the GET/POST handler exported by api/<name>.js (standard Request in, Response out)
   - static pages with clean URLs (/shop serves shop.html, /shop.html and /shop/ redirect to /shop), 404.html
   - the response headers listed in vercel.json, ETag revalidation, gzip for text
   Only public files are served: the root pages, assets/, and the lib/ modules the browser loads. Server code
   (api/, the rest of lib/, tests/, tools/, config) is never sent.
   Settings come from environment variables (the same names as on Vercel); see README "Hosting on Hostinger". */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { Readable } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".webp": "image/webp", ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".glb": "model/gltf-binary", ".gltf": "model/gltf+json",
  ".mp4": "video/mp4", ".webm": "video/webm", ".pdf": "application/pdf", ".webmanifest": "application/manifest+json",
};
const COMPRESS = /^(text\/|application\/(json|xml|manifest)|image\/svg|model\/gltf\+json)/;

// ---- response headers from vercel.json (same rules as on Vercel; later rules win for the same header) ----
const HEADER_RULES = (() => {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, "vercel.json"), "utf8"));
    return (cfg.headers || []).map((r) => ({ re: new RegExp("^" + r.source + "$"), headers: r.headers }));
  } catch { return []; }
})();
function headersFor(pathname) {
  const out = {};
  for (const r of HEADER_RULES) if (r.re.test(pathname)) for (const h of r.headers) out[h.key] = h.value;
  return out;
}

// ---- which lib/ modules the browser loads: those named as /lib/x.js in the pages or assets/js, plus their imports ----
const BROWSER_LIB = (() => {
  const found = new Set(), todo = [];
  const scan = (text) => { for (const m of text.matchAll(/\/lib\/([\w.-]+\.js)/g)) todo.push(m[1]); };
  for (const f of fs.readdirSync(ROOT)) if (f.endsWith(".html")) scan(fs.readFileSync(path.join(ROOT, f), "utf8"));
  const js = path.join(ROOT, "assets", "js");
  if (fs.existsSync(js)) for (const f of fs.readdirSync(js)) if (f.endsWith(".js")) scan(fs.readFileSync(path.join(js, f), "utf8"));
  while (todo.length) {
    const f = todo.pop(); if (found.has(f)) continue;
    const p = path.join(ROOT, "lib", f); if (!fs.existsSync(p)) continue;
    found.add(f);
    const src = fs.readFileSync(p, "utf8");
    for (const m of src.matchAll(/(?:from\s*|import\s*\(\s*)["']\.\/([\w.-]+\.js)/g)) todo.push(m[1]);
  }
  return found;
})();

function isPublic(rel) {
  const parts = rel.split("/");
  if (parts.some((p) => !p || p.startsWith("."))) return false;            // no dotfiles, no empty segments
  if (parts[0] === "assets") return true;
  if (parts[0] === "lib") return parts.length === 2 && BROWSER_LIB.has(parts[1]);
  return parts.length === 1 && /\.(html|txt|xml|ico|png|svg|webmanifest)$/.test(rel);
}

// ---- API: api/<name>.js exports GET / POST taking a standard Request ----
const handlers = new Map();
async function apiHandler(name) {
  if (!/^[a-z0-9-]+$/.test(name)) return null;
  if (!handlers.has(name)) {
    const file = path.join(ROOT, "api", name + ".js");
    handlers.set(name, fs.existsSync(file) ? await import(pathToFileURL(file).href) : null);
  }
  return handlers.get(name);
}

async function runApi(req, res, url, name) {
  const mod = await apiHandler(name);
  const fn = mod && (mod[req.method] || (req.method === "HEAD" && mod.GET));
  if (!fn) return send(res, mod ? 405 : 404, { "Content-Type": "application/json" }, JSON.stringify({ error: mod ? "Method not allowed" : "Not found" }));
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
  const hasBody = !["GET", "HEAD"].includes(req.method);
  const request = new Request(url, { method: req.method, headers, body: hasBody ? Readable.toWeb(req) : undefined, duplex: hasBody ? "half" : undefined });
  let response;
  try { response = await fn(request); }
  catch (e) {
    console.error(`/api/${name} failed`, e);
    return send(res, 500, { "Content-Type": "application/json" }, JSON.stringify({ error: "Server error" }));
  }
  const out = { ...headersFor(url.pathname) };
  response.headers.forEach((v, k) => { if (k !== "set-cookie") out[k] = v; });
  const cookies = response.headers.getSetCookie?.() || [];
  if (cookies.length) out["set-cookie"] = cookies;
  const body = req.method === "HEAD" ? null : Buffer.from(await response.arrayBuffer());
  send(res, response.status, out, body);
}

// ---- static files ----
function send(res, status, headers, body) {
  res.writeHead(status, headers);
  res.end(body ?? undefined);
}
function redirect(res, to) { send(res, 308, { Location: to }, null); }

const gzipped = new Map();   // compressed copies of text files; a few hundred KB for the whole site
function serveFile(req, res, file, pathname, status = 200) {
  const st = fs.statSync(file);
  const type = TYPES[path.extname(file).toLowerCase()] || "application/octet-stream";
  const etag = `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`;
  const headers = { "Content-Type": type, ETag: etag, "Last-Modified": st.mtime.toUTCString(), "Cache-Control": "public, max-age=0, must-revalidate", ...headersFor(pathname) };
  if (status === 200 && req.headers["if-none-match"] === etag) return send(res, 304, headers, null);
  let body = req.method === "HEAD" ? null : fs.readFileSync(file);
  if (body && COMPRESS.test(type) && body.length > 1024 && /\bgzip\b/.test(req.headers["accept-encoding"] || "")) {
    const key = file + etag;                      // the etag changes when the file does
    if (!gzipped.has(key)) gzipped.set(key, zlib.gzipSync(body));
    body = gzipped.get(key); headers["Content-Encoding"] = "gzip"; headers.Vary = "Accept-Encoding";
  }
  send(res, status, headers, body);
}

function notFound(req, res, pathname) {
  const page = path.join(ROOT, "404.html");
  if (fs.existsSync(page)) return serveFile(req, res, page, pathname, 404);
  send(res, 404, { "Content-Type": "text/plain" }, "Not found");
}

async function handle(req, res) {
  const proto = (req.headers["x-forwarded-proto"] || "http").split(",")[0].trim();
  const url = new URL(req.url, `${proto}://${req.headers.host || "localhost"}`);
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return send(res, 400, {}, "Bad request"); }
  if (pathname.includes("\0")) return send(res, 400, {}, "Bad request");

  const api = pathname.match(/^\/api\/([^/]+?)\/?$/);
  if (api) return runApi(req, res, url, api[1]);
  if (!["GET", "HEAD"].includes(req.method)) return send(res, 405, { Allow: "GET, HEAD" }, null);

  // trailingSlash: false, cleanUrls: true
  if (pathname.length > 1 && pathname.endsWith("/")) return redirect(res, pathname.replace(/\/+$/, "") + url.search);
  if (pathname.endsWith(".html")) return redirect(res, (pathname === "/index.html" ? "/" : pathname.slice(0, -5)) + url.search);

  const rel = path.posix.normalize(pathname).replace(/^\/+/, "") || "index.html";
  if (rel.startsWith("..")) return notFound(req, res, pathname);
  const candidates = path.extname(rel) ? [rel] : [rel + ".html", rel];
  for (const c of candidates) {
    if (!isPublic(c)) continue;
    const file = path.join(ROOT, c);
    if (!file.startsWith(ROOT + path.sep)) continue;
    try { if (fs.statSync(file).isFile()) return serveFile(req, res, file, pathname); } catch {}
  }
  notFound(req, res, pathname);
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error("request failed", e);
    if (!res.headersSent) send(res, 500, {}, "Server error");
  });
});
server.listen(PORT, () => console.log(`YOLO Australia site on port ${PORT}`));
