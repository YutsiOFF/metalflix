// Sert dist/ sur 127.0.0.1:5201 pour reproduire une page publique (GitHub Pages).
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { extname, join, normalize } from "node:path";

const ROOT = join(process.cwd(), "dist");
const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

createServer(async (req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  let file = normalize(join(ROOT, decodeURIComponent(url.pathname)));
  try {
    const info = await stat(file).catch(() => null);
    if (!info || info.isDirectory()) file = join(ROOT, "index.html");
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    res.end(body);
  } catch {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("introuvable");
  }
}).listen(5201, "127.0.0.1", () => console.log("dist sur http://127.0.0.1:5201"));
