/* Service LooStream → MetalFlix.
 *
 *   GET /api/resolve/:type/:id   interroge l'addon, normalise, numérote
 *   GET /api/stream/:token       relais des octets (le client ne voit pas d'URL)
 *   GET /player/:type/:id        page lecteur autonome (c'est l'iframe)
 *   GET /embed/:type/:id         code iframe prêt à coller
 *   GET /health
 *
 * Node seul, sans dépendance : `node server.mjs`. Le port n'est jamais exposé
 * publiquement ; nginx publie /ls/ et /api, /player, /embed sur le domaine.
 */

import { createServer } from "node:http";
import { Readable } from "node:stream";
import { CONFIG } from "./src/config.mjs";
import { NumberMap, titleKey, tupleHash } from "./src/naming.mjs";
import { fetchStreams, normaliseStreams } from "./src/addon.mjs";
import { getToken, putToken } from "./src/tokens.mjs";
import { renderPlayerPage } from "./src/player.mjs";

const map = await new NumberMap({ mapPath: CONFIG.mapPath, retiredPath: CONFIG.retiredPath }).open();
const cache = new Map();

const ID_PATTERN = /^(tt\d+(\:\d+\:\d+)?|tmdb:\d+(:\d+\:\d+)?)$/i;

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== "string";
  res.writeHead(status, {
    "content-type": isJson ? "application/json; charset=utf-8" : "text/html; charset=utf-8",
    "cache-control": "no-store",
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CONFIG.cacheTtlMs) {
    cache.delete(key);
    return null;
  }
  return hit.payload;
}

function cacheSet(key, payload) {
  cache.set(key, { at: Date.now(), payload });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
}

function subtitleTokens(entry) {
  return (entry.subtitles ?? [])
    .filter((sub) => typeof sub.url === "string" && /^https?:\/\//i.test(sub.url))
    .map((sub, index) => ({
      lang: sub.lang ?? sub.label ?? `piste ${index + 1}`,
      url: `/api/stream/${putToken({ url: sub.url, kind: "subtitle", ttlMs: CONFIG.tokenTtlMs })}`,
    }));
}

async function resolveTitle(type, id) {
  const key = titleKey(type, id);
  const cached = cacheGet(key);
  if (cached) return cached;

  const raw = await fetchStreams({
    type,
    id,
    addonUrl: CONFIG.addonUrl,
    accessKey: CONFIG.accessKey,
    userAgent: CONFIG.userAgent,
    configSegment: CONFIG.configSegment,
  });
  const tuples = normaliseStreams(raw, CONFIG.addonUrl);
  const numbers = await map.assign(key, tuples);

  const sources = [];
  for (const entry of tuples) {
    const number = numbers.get(tupleHash(entry.server, entry.lang, entry.quality));
    if (!number) continue; // plafond atteint : ni libellé, ni source
    sources.push({
      label: `MetalFlix-${number}`,
      number,
      server: entry.server,
      lang: entry.lang,
      quality: entry.quality,
      // Une playlist passe par hls.js ; un fichier MP4 se lit nativement.
      kind: /m3u8|\.mpd|\/proxy\/manifest/i.test(entry.url) ? "hls" : "file",
      stream: `/api/stream/${putToken({ url: entry.url, ttlMs: CONFIG.tokenTtlMs })}`,
      subtitles: subtitleTokens(entry),
    });
  }

  const payload = { type, id, empty: sources.length === 0, sources };
  cacheSet(key, payload);
  return payload;
}

function decodeId(rest) {
  return decodeURIComponent(rest);
}

function readRoute(pathname) {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "api" && parts[1] === "resolve") {
    return { name: "resolve", type: parts[2], id: decodeId(parts.slice(3).join("/")) };
  }
  if (parts[0] === "api" && parts[1] === "stream") {
    return { name: "stream", token: parts[2] || "" };
  }
  if (parts[0] === "player") {
    return { name: "player", type: parts[1], id: decodeId(parts.slice(2).join("/")) };
  }
  if (parts[0] === "embed") {
    return { name: "embed", type: parts[1], id: decodeId(parts.slice(2).join("/")) };
  }
  if (parts[0] === "health") return { name: "health" };
  return { name: "none" };
}

function playerHeaders() {
  const ancestors = CONFIG.frameOrigins.join(" ");
  return {
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
      // hls.js parse dans un Web Worker monté depuis un blob.
      "worker-src 'self' blob:",
      "child-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https:",
      "media-src 'self' blob: data: https:",
      "connect-src 'self' https:",
      `frame-ancestors 'self' ${ancestors}`,
    ].join("; "),
  };
}

async function proxyStream(token, req, res) {
  const entry = getToken(token);
  if (!entry) return send(res, 404, { error: "lien expiré" });

  const headers = { "user-agent": CONFIG.userAgent, accept: "*/*", ...entry.headers };
  if (req.headers.range) headers.range = req.headers.range;

  let upstream;
  try {
    upstream = await fetch(entry.url, { headers, redirect: "follow" });
  } catch {
    return send(res, 502, { error: "flux injoignable" });
  }

  const type = upstream.headers.get("content-type") || "";
  const isPlaylist = /mpegurl/i.test(type) || /\.m3u8(\?|$)/i.test(entry.url);

  if (isPlaylist && upstream.ok) {
    const text = await upstream.text();
    const lines = text.split(/\r?\n/).map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      const target = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF)/i.test(trimmed)
        ? /URI="([^"]+)"/i.exec(trimmed)?.[1]
        : null;
      if (target) {
        const absolute = new URL(target, entry.url).toString();
        const nested = putToken({ url: absolute, ttlMs: CONFIG.tokenTtlMs });
        return trimmed.replace(target, `/api/stream/${nested}`);
      }
      if (trimmed.startsWith("#")) return line;
      const absolute = new URL(trimmed, entry.url).toString();
      return `/api/stream/${putToken({ url: absolute, ttlMs: CONFIG.tokenTtlMs })}`;
    });
    res.writeHead(200, {
      "content-type": "application/vnd.apple.mpegurl",
      "cache-control": "no-store",
      // Le site peut être servi par une autre origine (GitHub Pages).
      "access-control-allow-origin": "*",
    });
    return res.end(lines.join("\n"));
  }

  const passthrough = {
    "content-type": type || "application/octet-stream",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
  };
  for (const name of ["content-length", "content-range", "accept-ranges", "last-modified", "etag"]) {
    const value = upstream.headers.get(name);
    if (value) passthrough[name] = value;
  }
  res.writeHead(upstream.status, passthrough);
  if (!upstream.body) return res.end();

  // Un hébergeur qui coupe le flux au milieu (content-length plus court que
  // prévu) ne doit jamais tuer le service : on ferme la réponse et on continue.
  const body = Readable.fromWeb(upstream.body);
  body.on("error", () => res.destroy());
  res.on("close", () => body.destroy());
  body.pipe(res);
}

function embedPage(origin, type, id) {
  const src = `${origin}/player/${type}/${encodeURIComponent(id)}`;
  const code = `<iframe src="${src}" width="960" height="540" style="border:0;width:100%;aspect-ratio:16/9;display:block" title="MetalFlix" allow="autoplay; fullscreen; picture-in-picture; encrypted-media" allowfullscreen referrerpolicy="origin" loading="lazy"></iframe>`;
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8" /><title>MetalFlix · embed</title>
<style>body{margin:0;background:#0b0b0f;color:#eee;font:14px/1.5 system-ui,sans-serif;padding:20px}
textarea{width:100%;min-height:92px;background:#14141b;color:#ddd;border:1px solid #2a2a35;border-radius:8px;padding:10px;font:12px/1.5 ui-monospace,monospace}
h1{font-size:16px;margin:0 0 12px}h2{font-size:12px;text-transform:uppercase;letter-spacing:.08em;color:#999;margin:22px 0 8px}
.preview{margin-top:10px;border:1px solid #2a2a35;border-radius:10px;overflow:hidden}</style></head>
<body>
<h1>MetalFlix · ${type} ${id}</h1>
<h2>Code à coller</h2>
<textarea readonly onclick="this.select()">${code.replace(/</g, "&lt;")}</textarea>
<h2>Aperçu</h2>
<div class="preview">${code}</div>
</body></html>`;
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? "127.0.0.1"}`);
  const route = readRoute(url.pathname);
  const origin = `${url.protocol}//${url.host}`;

  // Préflight : le site peut appeler ce service depuis une autre origine.
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET, OPTIONS",
      "access-control-allow-headers": "range, content-type",
      "access-control-expose-headers": "content-length, content-range, accept-ranges",
      "access-control-max-age": "86400",
      // Une page publique (github.io) appelle ce service local : le navigateur
      // exige cet accord pour joindre le réseau privé.
      "access-control-allow-private-network": "true",
      "private-network-access": "true",
    });
    return res.end();
  }

  // Toutes les réponses sont lisibles depuis une autre origine.
  res.setHeader("access-control-allow-origin", "*");
  res.setHeader("access-control-allow-private-network", "true");

  try {
    if (route.name === "health") {
      return send(res, 200, { ok: true, service: "metalflix-loostream", map: CONFIG.mapPath });
    }

    if (route.name === "resolve") {
      if (!["movie", "series"].includes(route.type) || !ID_PATTERN.test(route.id)) {
        return send(res, 400, { error: "type ou id invalide" });
      }
      let payload;
      try {
        payload = await resolveTitle(route.type, route.id);
      } catch {
        return send(res, 502, { error: "addon injoignable", empty: true, sources: [] });
      }
      return send(res, payload.empty ? 404 : 200, payload, { "access-control-allow-origin": "*" });
    }

    if (route.name === "stream") return await proxyStream(route.token, req, res);

    if (route.name === "player") {
      if (!["movie", "series"].includes(route.type)) return send(res, 400, "Type invalide");
      const html = renderPlayerPage({
        type: route.type,
        id: route.id,
        title: url.searchParams.get("title") ?? "",
        frameAncestors: CONFIG.frameOrigins,
      });
      return send(res, 200, html, playerHeaders());
    }

    if (route.name === "embed") {
      if (!["movie", "series"].includes(route.type)) return send(res, 400, "Type invalide");
      return send(res, 200, embedPage(origin, route.type, route.id));
    }

    send(res, 404, "Introuvable");
  } catch (error) {
    send(res, 500, { error: String(error?.message ?? error) });
  }
});

server.on("clientError", (_error, socket) => socket.destroy());

// Dernier filet : une erreur réseau isolée ne doit pas arrêter le service.
process.on("uncaughtException", (error) => {
  console.error("[loostream] erreur non gérée :", error?.message ?? error);
});
process.on("unhandledRejection", (error) => {
  console.error("[loostream] promesse rejetée :", error?.message ?? error);
});

server.listen(CONFIG.port, "127.0.0.1", () => {
  console.log(`[loostream] http://127.0.0.1:${CONFIG.port} → addon ${CONFIG.addonUrl}`);
});
