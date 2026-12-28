import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { pipeline } from "node:stream/promises";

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

// Only the packaged, immutable website directory is served. Never fall back
// to the working directory or expose the helper and its private settings.
export async function serveEditor(req, res, dist) {
  if (!["HEAD", "GET"].includes(req.method)) return res.writeHead(405).end();
  const url = new URL(req.url, "http://127.0.0.1");
  const parts = decodeURIComponent(url.pathname).slice(1).split("/");
  if (parts.some((part) => part.startsWith(".") || /[\\:\0]/.test(part)))
    return res.writeHead(404).end();
  if (["about", "connect", "read-the-docs"].includes(url.pathname.slice(1)))
    return res.writeHead(302, { Location: url.pathname + "/" + url.search }).end();
  if (parts.at(-1) === "") parts.push("index.html");
  const filename = join(dist, ...parts);
  const info = await stat(filename).catch(() => null);
  if (!info?.isFile()) return res.writeHead(404).end();
  res.writeHead(200, {
    "Content-Type": media.get(extname(filename)) ?? "application/octet-stream",
    "Content-Length": info.size,
    "Cache-Control": "no-cache",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "origin",
  });
  if (req.method === "HEAD") return res.end();
  await pipeline(createReadStream(filename), res);
}
