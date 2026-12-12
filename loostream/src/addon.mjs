/* Client de l'addon LooStream.
 *
 * L'addon répond du JSON Stremio : GET /stream/{type}/{id}.json → { streams: [] }.
 * Il reste sur 127.0.0.1 : seul ce service lui parle.
 */

const PROXY_MARKS = ["\u{1F3E0}", "\u2601\uFE0F"]; // 🏠 Proxy, ☁️ MFP
const DIRECT_MARK = "\u{1F680}"; // 🚀 Direct : mort dans un navigateur

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Un flux est gardé s'il passe par l'addon : soit marqué 🏠/☁️, soit « 🚀 Direct »
 * mais servi par l'addon lui-même (moviebox, /proxy/...). Un direct hébergé chez
 * un tiers est écarté : mort dans une iframe.
 */
export function isProxied(stream, addonOrigin = "") {
  const text = `${stream?.name ?? ""} ${stream?.description ?? ""} ${stream?.title ?? ""}`;
  const url = String(stream?.url ?? "");
  if (text.includes(DIRECT_MARK)) {
    return Boolean(addonOrigin) && url.startsWith(addonOrigin);
  }
  return PROXY_MARKS.some((mark) => text.includes(mark));
}

export function detectLang(text) {
  const value = String(text ?? "").toUpperCase();
  if (/\bVOSTFR\b|\bVOST\b|\bSUBFRENCH\b|\bSUB\s?FR\b/.test(value)) return "VOSTFR";
  if (/\bMULTI\b/.test(value)) return "MULTI";
  if (/\bTRUEFRENCH\b|\bTRUE\s?FRENCH\b|\bVF\b|\bFRENCH\b|\bFR\b/.test(value)) return "VF";
  if (/\bVO\b|\bVOSTA\b/.test(value)) return "VO";
  return "\u2014";
}

export function detectQuality(text) {
  const value = String(text ?? "").toUpperCase();
  if (/\b2160P?\b|\b4K\b|\bUHD\b/.test(value)) return "4K";
  if (/\b1080P?\b|\bFHD\b/.test(value)) return "1080";
  if (/\b720P?\b/.test(value)) return "720";
  if (/\b480P?\b/.test(value)) return "480";
  if (/\bHD\b/.test(value)) return "HD";
  return "SD";
}

const QUALITY_RANK = { "4K": 4, "1080": 3, "720": 2, "HD": 1, "480": 1, SD: 0 };

function cleanServerName(raw) {
  return String(raw ?? "")
    .replace(/[\uFE0F\uFE0E\u200D\u200B]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF]/gu, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/\([^)]*\)/g, " ")
    .split(/[|•·]/)[0]
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 28);
}

/** Nom d'hébergeur : il reste en `data-*`, jamais dans le libellé visible. */
export function detectServer(stream) {
  // Le nom peut être « 🎬 1080p\nMovieBox » : la qualité seule n'est pas un nom.
  const lines = String(stream?.name ?? "")
    .split("\n")
    .map(cleanServerName)
    .filter((line) => line && !/^\W*(\d{3,4}p|4k|fhd|uhd|hd|sd|hdrip)\W*$/i.test(line));
  if (lines.length) return lines[0];
  const name = cleanServerName(stream?.name);
  if (name) return name;
  const match = /(?:serveur|hoster|host|source)\s*:\s*([^\n|]+)/i.exec(`${stream?.description ?? ""}`);
  if (match) return cleanServerName(match[1]);
  const line = String(stream?.description ?? "")
    .split("\n")
    .map((value) => cleanServerName(value))
    .find(Boolean);
  return line || "source";
}

/**
 * Garde les flux proxifiés, déduplique sur serveur + langue, trie.
 * @returns {Array<{server:string, lang:string, quality:string, url:string, subtitles:Array}>}
 */
export function normaliseStreams(streams, addonOrigin = "") {
  const kept = [];
  const seen = new Map();

  for (const stream of streams ?? []) {
    if (!stream || typeof stream.url !== "string" || !/^https?:\/\//i.test(stream.url)) continue;
    if (!isProxied(stream, addonOrigin)) continue;
    const text = `${stream.name ?? ""} ${stream.description ?? ""} ${stream.title ?? ""}`;
    const entry = {
      server: detectServer(stream),
      lang: detectLang(text),
      quality: detectQuality(text),
      url: stream.url,
      subtitles: Array.isArray(stream.subtitles) ? stream.subtitles.filter((s) => s && s.url) : [],
    };
    // Un tuple = serveur + langue + qualité : chaque variante est une source.
    const key = `${entry.server.toLowerCase()}|${entry.lang}|${entry.quality}`;
    const previous = seen.get(key);
    if (previous === undefined) {
      seen.set(key, kept.length);
      kept.push(entry);
      continue;
    }
    // Doublon exact : on garde le meilleur rang de qualité (même clé, même rang).
    if (QUALITY_RANK[entry.quality] > QUALITY_RANK[kept[previous].quality]) kept[previous] = entry;
  }

  return kept.sort((a, b) => {
    const byQuality = QUALITY_RANK[b.quality] - QUALITY_RANK[a.quality];
    if (byQuality !== 0) return byQuality;
    const byLang = (a.lang === "VF" ? 0 : 1) - (b.lang === "VF" ? 0 : 1);
    if (byLang !== 0) return byLang;
    return a.server.localeCompare(b.server, "fr");
  });
}

/** GET /stream/{type}/{id}.json, avec réessai court sur 429 (100 req/min). */
export async function fetchStreams({ type, id, addonUrl, accessKey, userAgent, configSegment = "" }) {
  const query = accessKey ? `?access_key=${encodeURIComponent(accessKey)}` : "";
  // LooStream lit sa configuration dans le premier segment du chemin.
  const prefix = configSegment ? `/${configSegment}` : "";
  const url = `${addonUrl}${prefix}/stream/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json${query}`;
  const delays = [300, 700, 1500];
  let lastError;

  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json", "user-agent": userAgent },
        signal: AbortSignal.timeout(15_000),
      });
      if (response.status === 429 && attempt < delays.length) {
        await sleep(delays[attempt]);
        continue;
      }
      if (!response.ok) throw new Error(`addon ${response.status}`);
      const payload = await response.json();
      return Array.isArray(payload?.streams) ? payload.streams : [];
    } catch (error) {
      lastError = error;
      if (attempt < delays.length) {
        await sleep(delays[attempt]);
        continue;
      }
    }
  }
  throw lastError ?? new Error("addon injoignable");
}
