import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { createBrotliDecompress } from "node:zlib";

const media = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".css": "text/css",
    ".wasm": "application/wasm",
    ".woff2": "font/woff2",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".jpg": "image/jpeg",
    ".webp": "image/webp",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
  }),
);

// Plain development builds have no index. The installed editor is immutable
// and shares one lookup across all requests, including simultaneous imports.
const indexes = new Map();
function lengths(dist) {
  if (!indexes.has(dist)) {
    const index = readFile(join(dist, ".br", ".lengths.json"), "utf8")
      .then(JSON.parse)
      .catch((error) => {
        if (error.code === "ENOENT") return {};
        throw error;
      });
    indexes.set(dist, index);
  }
  return indexes.get(dist);
}

function encoding(header = "", packed) {
  const weights = new Map();
  for (const item of header.toLowerCase().split(",")) {
    const [name, weight] = item.trim().split(/\s*;\s*/);
    const q = weight === undefined ? 1 : Number(/^q\s*=\s*([\d.]+)$/.exec(weight)?.[1]);
    weights.set(name, q >= 0 && q <= 1 ? q : 0);
  }
  const br = weights.get("br") ?? weights.get("*") ?? 0;
  const identity = weights.get("identity");
  if (packed && br > 0 && br >= (identity ?? 0)) return "br";
  if (identity === 0 || (identity === undefined && weights.get("*") === 0)) return null;
  return "identity";
}

// Only the packaged, immutable website directory is served. Never fall back
// to the working directory or expose the helper and its private settings.
export async function serveEditor(req, res, dist) {
  if (!["HEAD", "GET"].includes(req.method)) return res.writeHead(405).end();
  const url = new URL(req.url, "http://127.0.0.1");
  const parts = decodeURIComponent(url.pathname).slice(1).split("/");
  if (parts.some((part) => part.startsWith(".") || /[\\:\0]/.test(part)))
    return res.writeHead(404).end();
  if (["about", "connect", "read-the-docs"].includes(url.pathname.slice(1)))
    return res.writeHead(302, { Location: `${url.pathname}/${url.search}` }).end();
  if (parts.at(-1) === "") parts.push("index.html");
  const sizes = await lengths(dist);
  const key = parts.join("/");
  const packed = Object.hasOwn(sizes, key);
  const filename = join(packed ? join(dist, ".br") : dist, ...parts);
  const info = await stat(filename).catch(() => null);
  if (!info?.isFile()) return res.writeHead(404).end();
  const selected = encoding(req.headers["accept-encoding"], packed);
  if (!selected) return res.writeHead(406, { Vary: "Accept-Encoding" }).end();
  const decode = packed && selected === "identity";
  res.writeHead(200, {
    "Content-Type": media.get(extname(filename)) ?? "application/octet-stream",
    "Content-Length": decode ? sizes[key] : info.size,
    ...(selected === "br" ? { "Content-Encoding": "br" } : {}),
    Vary: "Accept-Encoding",
    "Cache-Control": "no-cache",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "origin",
  });
  if (req.method === "HEAD") return res.end();
  const file = createReadStream(filename);
  if (decode) await pipeline(file, createBrotliDecompress(), res);
  else await pipeline(file, res);
}
