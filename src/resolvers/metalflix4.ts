/**
 * MetalFlix - 4 — films MP4 et séries HLS de purstream.eat.
 *
 * La source ne publie pas d'URL stable : la fiche rend son lien de lecture en
 * JavaScript, et l'API attend un identifiant global. Le module retrouve donc
 * l'ID par la recherche officielle du site, puis demande à l'API une source
 * `format: "mp4"` pour un film, `format: "hls"` pour un épisode. Aucun
 * identifiant de titre n'est écrit ici.
 *
 * L'API est sans jeton. Son hôte change quand purstream change de domaine :
 * `PURSTREAM_API_HOST` le remplace, et purstream.wiki publie les changements.
 * Le CDN vient de la réponse de l'API ; `PURSTREAM_CDN_HOST` sert de nœud par
 * défaut et de secours. Les séries passent par `PURSTREAM_HLS_HOST`.
 *
 * Le CDN refuse le référent de GitHub Pages et ne répond qu'à celui de
 * purstream. La route 302 rend l'URL signée à un client d'API ; la page passe
 * par le relais `/media`, qui remet le bon référent et transmet les octets.
 * Une série rend une 302 vers sa playlist HLS ; le cadre isolé du lecteur la
 * charge sans référent, car le CDN HLS bloque aussi l'origine du site.
 *
 * Toutes les fonctions publiques rendent un état : aucune ne jette.
 */

/* ------------------------------------------------------------------ types -- */

export interface Metalflix4Input {
  /** Slug de la fiche (`999999-malfaisante` accepté : l'ID est revérifié). */
  slug?: string;
  title: string;
  originalTitle?: string;
  year?: number | null;
  type?: "movie" | "series";
  /** Série : épisode demandé. Ignoré pour un film. */
  season?: number;
  episode?: number;
}

export type Metalflix4Format = "mp4" | "hls";

export type Metalflix4Stage = "id" | "stream" | "range" | "";

export interface Metalflix4Result {
  ok: boolean;
  /** URL signée finale. Vide sur échec ; jamais journalisée. */
  url: string;
  /** ID purstream trouvé (0 si la recherche a échoué). */
  id: number;
  slug: string;
  /** `pro1`, `pro2`… du CDN, vide sur échec. */
  node: string;
  /** MP4 pour un film, HLS pour une série. */
  format: Metalflix4Format;
  /** Dernier code HTTP utile (recherche, API, CDN). */
  status: number;
  detail: string;
  stage: Metalflix4Stage;
  /** Vrai si le cache a répondu sans nouvelle requête. */
  cached: boolean;
  /** Nombre de requêtes de recherche faites par cet appel (0 si cache). */
  searches: number;
}

export interface Metalflix4Config {
  apiHost?: string;
  cdnHost?: string;
  hlsHost?: string;
}

export interface Metalflix4Health {
  cacheSize: number;
  ids: number;
  resolutions: number;
  failed: number;
  lastNode: string;
  lastAt: number;
}

interface FoundTitle {
  id: number;
  title: string;
  year: number | null;
  type: string;
  score: number;
}

interface CachedStream {
  value: Metalflix4Result;
  expires: number;
}

interface CachedId {
  id: number;
  title: string;
  year: number | null;
  expires: number;
}

interface Lookup {
  id: number;
  title: string;
  year: number | null;
  searches: number;
  status: number;
}

/* ------------------------------------------------------------- constantes -- */

const DEFAULT_API = "https://api.purstream.eat";
const DEFAULT_CDN = "https://pro1.goliath.website";
const DEFAULT_HLS = "https://free.finepulfe.xyz";
const REFERER = "https://purstream.eat/";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const TIMEOUT = 8000;
const ATTEMPTS = 3;
const BACKOFF = [1000, 3000, 7000];
/** Trois requêtes simultanées au plus vers purstream et son API. */
const MAX_INFLIGHT = 3;
const CACHE_TTL = 30 * 60 * 1000;
const ID_TTL = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;

const ROMAN: Record<string, string> = {
  viii: "8",
  vii: "7",
  iii: "3",
  vi: "6",
  iv: "4",
  ix: "9",
  ii: "2",
  v: "5",
  x: "10",
};

/* ------------------------------------------------------------ utilitaires -- */

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function trace(entry: Record<string, unknown>) {
  // Jamais l'URL du CDN ni l'URL signée : slug, étape, code HTTP.
  console.warn("[metalflix4]", entry);
}

function strip(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

/** Accents, ponctuation, articles et numéros d'opus ramenés à une clé. */
export function normTitle(value: string): string {
  return strip(value)
    .toLowerCase()
    .replace(/&/g, "et")
    .replace(/\b1(?:ere|re)\b/g, "1")
    .replace(/\b(\d)(?:eme|e)\b/g, "$1")
    .replace(/\b(viii|vii|iii|vi|iv|ix|ii|v|x)\b/g, (word) => ROMAN[word])
    .replace(/[^a-z0-9]/g, "");
}

/** Sørensen–Dice sur les bigrammes, pour les titres proches. */
function similarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i += 1) {
    const gram = a.slice(i, i + 2);
    grams.set(gram, (grams.get(gram) ?? 0) + 1);
  }
  let hits = 0;
  for (let i = 0; i < b.length - 1; i += 1) {
    const gram = b.slice(i, i + 2);
    const left = grams.get(gram) ?? 0;
    if (left > 0) {
      hits += 1;
      grams.set(gram, left - 1);
    }
  }
  return (2 * hits) / (a.length - 1 + b.length - 1);
}

function slugify(value: string): string {
  return strip(value)
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function cleanSlug(value: string | undefined): string {
  return String(value ?? "")
    .replace(/^\d{1,10}-/, "")
    .replace(/^-+|-+$/g, "");
}

function yearOf(value: unknown): number | null {
  const match = /(19|20)\d{2}/.exec(String(value ?? ""));
  return match ? Number(match[0]) : null;
}

function nodeOf(url: string): string {
  return /^https?:\/\/(pro\d+)\./i.exec(url)?.[1].toLowerCase() ?? "";
}

function normalizeConfig(config: Metalflix4Config = {}) {
  return {
    apiHost: String(config.apiHost || DEFAULT_API).replace(/\/+$/, ""),
    cdnHost: String(config.cdnHost || DEFAULT_CDN).replace(/\/+$/, ""),
    hlsHost: String(config.hlsHost || DEFAULT_HLS).replace(/\/+$/, ""),
  };
}

function absolute(url: string, cdnHost: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  return `${cdnHost}/${url.replace(/^\/+/, "")}`;
}

/**
 * Le CDN vient de l'API, mais il ne doit pas pouvoir pointer ailleurs : le
 * Worker irait le chercher avec ses propres accès réseau. On accepte le nœud
 * configuré et le pool `proN.goliath.website` ; un nouveau domaine passe par
 * `PURSTREAM_CDN_HOST` (voir purstream.wiki).
 */
function cdnAllowed(url: string, cdnHost: string): boolean {
  try {
    const target = new URL(url);
    if (target.protocol !== "https:") return false;
    const configured = new URL(cdnHost).hostname.toLowerCase();
    return target.hostname.toLowerCase() === configured || /^pro\d+\.goliath\.website$/i.test(target.hostname);
  } catch {
    return false;
  }
}

/** Le HLS vient d'un autre hôte que le MP4 ; il est aussi vérifié. */
function hlsAllowed(url: string, hlsHost: string): boolean {
  try {
    const target = new URL(url);
    if (target.protocol !== "https:") return false;
    const configured = new URL(hlsHost).hostname.toLowerCase();
    return target.hostname.toLowerCase() === configured || /(^|\.)finepulfe\.xyz$/i.test(target.hostname);
  } catch {
    return false;
  }
}

function lookupKey(input: Metalflix4Input): string {
  return `${input.type === "series" ? "series" : "movie"}:${normTitle(input.title)}:${input.year ?? ""}`;
}

function cacheKey(input: Metalflix4Input): string {
  return input.type === "series"
    ? `${lookupKey(input)}:s${input.season ?? 1}:e${input.episode ?? 1}`
    : lookupKey(input);
}

function titleMatches(candidate: string, input: Metalflix4Input): boolean {
  const left = normTitle(candidate);
  const right = normTitle(input.title);
  const alt = input.originalTitle ? normTitle(input.originalTitle) : "";
  return left === right || (alt !== "" && left === alt) || similarity(left, right) >= 0.62;
}

/* --------------------------------------------------------------- limiteur -- */

let inflight = 0;
const waiting: (() => void)[] = [];

/** Trois requêtes simultanées au plus. */
async function withSlot<T>(job: () => Promise<T>): Promise<T> {
  if (inflight >= MAX_INFLIGHT) await new Promise<void>((resolve) => waiting.push(resolve));
  inflight += 1;
  try {
    return await job();
  } finally {
    inflight -= 1;
    waiting.shift()?.();
  }
}

function timedFetch(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

/**
 * 3 tentatives, backoff sur 429 et 5xx. Un 403/404 est définitif : il dit que
 * l'URL ou l'ID ne vaut rien, pas que le réseau est instable.
 */
async function fetchRetry(url: string, init: RequestInit): Promise<Response> {
  let last: Response | null = null;
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      const res = await withSlot(() => timedFetch(url, init));
      last = res;
      if (res.status !== 429 && res.status < 500) return res;
      await res.body?.cancel();
    } catch {
      last = null;
    }
    if (attempt < ATTEMPTS - 1) await sleep(BACKOFF[Math.min(attempt, BACKOFF.length - 1)]);
  }
  if (last) return last;
  throw new Error("purstream ne répond pas");
}

/* --------------------------------------------------------------- recherche -- */

async function search(
  query: string,
  input: Metalflix4Input,
  apiHost: string,
): Promise<{ found: FoundTitle[]; status: number }> {
  const url = `${apiHost}/api/v1/search-bar/search/${encodeURIComponent(query)}`;
  let res: Response;
  try {
    res = await fetchRetry(url, {
      headers: { accept: "application/json", "user-agent": UA },
      cache: "no-store",
    });
  } catch {
    return { found: [], status: 0 };
  }

  let data: unknown;
  try {
    data = await res.json();
  } catch {
    return { found: [], status: res.status };
  }

  const items = (data as { data?: { items?: { movies?: { items?: unknown[] } } } })?.data?.items?.movies?.items;
  if (!Array.isArray(items)) return { found: [], status: res.status };

  const target = normTitle(input.title);
  const alt = input.originalTitle ? normTitle(input.originalTitle) : "";
  const year = Number(input.year) || null;
  const expected = input.type === "series" ? "tv" : "movie";

  const found = items
    .map((raw): FoundTitle | null => {
      const item = raw as { id?: number; type?: string; title?: string; release_date?: string };
      const title = String(item.title ?? "");
      const normalized = normTitle(title);
      const exact = normalized === target || (alt !== "" && normalized === alt);
      const near = Math.max(similarity(normalized, target), alt ? similarity(normalized, alt) : 0);
      const itemYear = yearOf(item.release_date);
      const sameYear = year !== null && itemYear === year;
      const nearYear = year !== null && itemYear !== null && Math.abs(itemYear - year) <= 1;
      const score = (exact ? 100 : near * 60) + (sameYear ? 20 : nearYear ? 8 : 0) + (item.type === expected ? 5 : 0);
      if (!item.id || item.type !== expected || score < 42) return null;
      return { id: Number(item.id), title, year: itemYear, type: String(item.type), score };
    })
    .filter((entry): entry is FoundTitle => entry !== null)
    .sort((a, b) => b.score - a.score);

  return { found, status: res.status };
}

/** La fiche `media/{id}/sheet` vérifie un ID numérique déjà présent dans l'URL. */
async function sheet(
  id: number,
  input: Metalflix4Input,
  apiHost: string,
): Promise<{ id: number; title: string; year: number | null; type: string } | null> {
  let res: Response;
  try {
    res = await fetchRetry(`${apiHost}/api/v1/media/${id}/sheet`, {
      headers: { accept: "application/json", "user-agent": UA },
      cache: "no-store",
    });
  } catch {
    return null;
  }
  if (!res.ok) return null;
  try {
    const data = (await res.json()) as {
      data?: { items?: { id?: number; type?: string; title?: string; releaseDate?: string } };
    };
    const item = data?.data?.items;
    if (!item?.id || !item.title || !titleMatches(item.title, input)) return null;
    return {
      id: Number(item.id),
      title: String(item.title),
      year: yearOf(item.releaseDate),
      type: String(item.type ?? ""),
    };
  } catch {
    return null;
  }
}

async function findId(
  input: Metalflix4Input,
  apiHost: string,
): Promise<{ lookup: Lookup | null; searches: number; status: number }> {
  let searches = 0;
  let status = 0;

  // Un slug de fiche réelle contient `{id}-{slug}`. On le vérifie, mais un ID
  // faux (999999-malfaisante) ne doit jamais l'emporter sur la recherche.
  const expected = input.type === "series" ? "tv" : "movie";
  const numeric = /^(\d{1,10})-/.exec(String(input.slug ?? ""));
  if (numeric) {
    const checked = await sheet(Number(numeric[1]), input, apiHost);
    if (checked) {
      if (checked.type !== expected) {
        return { lookup: null, searches, status: 200 };
      }
      return {
        lookup: { id: checked.id, title: checked.title, year: checked.year, searches, status: 200 },
        searches,
        status: 200,
      };
    }
  }

  const queries = [input.title, input.originalTitle].filter(
    (value, index, list): value is string => Boolean(value && value.trim()) && list.indexOf(value) === index,
  );
  for (const query of queries) {
    searches += 1;
    const result = await search(query, input, apiHost);
    status = result.status;
    const best = result.found[0];
    if (best) {
      return { lookup: { id: best.id, title: best.title, year: best.year, searches, status }, searches, status };
    }
  }

  return { lookup: null, searches, status };
}

/* ------------------------------------------------------------------ lecture -- */

async function sourceOf(
  id: number,
  input: Metalflix4Input,
  apiHost: string,
): Promise<{ url: string; format: Metalflix4Format; status: number; detail: string }> {
  const series = input.type === "series";
  const season = Math.max(1, Number(input.season) || 1);
  const episode = Math.max(1, Number(input.episode) || 1);
  const path = series
    ? `/api/v1/stream/${id}/episode?season=${season}&episode=${episode}`
    : `/api/v1/stream/${id}`;
  let res: Response;
  try {
    res = await fetchRetry(`${apiHost}${path}`, {
      headers: { accept: "application/json", "user-agent": UA },
      cache: "no-store",
    });
  } catch {
    return { url: "", format: series ? "hls" : "mp4", status: 0, detail: "L'API purstream ne répond pas" };
  }
  if (!res.ok) {
    return { url: "", format: series ? "hls" : "mp4", status: res.status, detail: `L'API répond ${res.status}` };
  }

  try {
    const data = (await res.json()) as {
      data?: { items?: { sources?: { stream_url?: string; format?: string }[] } };
    };
    const sources = data?.data?.items?.sources;
    const wanted = series ? "m3u8" : "mp4";
    const picked = Array.isArray(sources)
      ? sources.find(
          (entry) =>
            String(entry.format ?? "").toLowerCase() === wanted &&
            /^https?:\/\//i.test(String(entry.stream_url ?? "")),
        )
      : null;
    if (!picked?.stream_url) {
      return {
        url: "",
        format: series ? "hls" : "mp4",
        status: res.status,
        detail: series ? "Aucun HLS pour cet épisode" : "Aucune source MP4",
      };
    }
    return { url: String(picked.stream_url), format: series ? "hls" : "mp4", status: res.status, detail: "" };
  } catch {
    return { url: "", format: series ? "hls" : "mp4", status: res.status, detail: "Réponse JSON invalide" };
  }
}

/**
 * Le premier kilo-octet est la preuve : le CDN répond 206, sans Content-Type,
 * et le corps commence par `ftyp`. Une page HTML (redirection Telegram) est
 * rejetée.
 */
async function validate(
  url: string,
  cdnHost: string,
): Promise<{ ok: boolean; final: string; status: number; detail: string }> {
  const target = absolute(url, cdnHost);
  let last = { ok: false, final: target, status: 0, detail: "Le CDN ne répond pas" };
  if (!cdnAllowed(target, cdnHost)) {
    return { ok: false, final: target, status: 0, detail: "Hôte CDN non autorisé" };
  }

  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      const res = await withSlot(() =>
        timedFetch(target, {
          redirect: "follow",
          headers: {
            referer: REFERER,
            "user-agent": UA,
            range: "bytes=0-1023",
            accept: "*/*",
          },
          cache: "no-store",
        }),
      );
      const type = res.headers.get("content-type") || "";
      const final = res.url || target;
      // Un 200 sans respect du Range téléchargerait 8,5 Go : on refuse avant
      // de lire le corps. Le CDN répond 206 pour la sonde de 1 Ko ; un 200
      // n'est accepté que si sa taille est petite et connue.
      const length = Number(res.headers.get("content-length") || "0");
      if (res.status === 200 && (!length || length > 8192)) {
        await res.body?.cancel();
        last = { ok: false, final, status: 200, detail: "Le CDN ignore Range" };
        return last;
      }
      if (res.status === 206 && length > 8192) {
        await res.body?.cancel();
        last = { ok: false, final, status: 206, detail: "Le CDN renvoie trop d'octets" };
        return last;
      }
      if (res.status === 200 || res.status === 206) {
        const body = await res.arrayBuffer();
        // `ftyp` à l'offset 4 : le corps est un MP4, pas une page d'erreur.
        const head = new Uint8Array(body.slice(0, 12));
        const ftyp =
          head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70;
        if (!/text\/html/i.test(type) && ftyp) {
          return { ok: true, final, status: res.status, detail: "" };
        }
        last = { ok: false, final, status: res.status, detail: "Le CDN renvoie une page, pas le fichier" };
      } else {
        last = { ok: false, final, status: res.status, detail: `Le CDN répond ${res.status}` };
        await res.body?.cancel();
      }
      if (res.status !== 429 && res.status < 500) return last;
    } catch {
      last = { ok: false, final: target, status: 0, detail: "Le CDN ne répond pas" };
    }
    if (attempt < ATTEMPTS - 1) await sleep(BACKOFF[Math.min(attempt, BACKOFF.length - 1)]);
  }
  return last;
}

/* ------------------------------------------------------------------- cache -- */

const streamCache = new Map<string, CachedStream>();
const idCache = new Map<string, CachedId>();
const pending = new Map<string, Promise<Metalflix4Result>>();

let resolutions = 0;
let failures = 0;
let lastNode = "";
let lastAt = 0;

function purge() {
  const now = Date.now();
  for (const [key, entry] of streamCache) {
    if (entry.expires <= now) streamCache.delete(key);
  }
  for (const [key, entry] of idCache) {
    if (entry.expires <= now) idCache.delete(key);
  }
  while (streamCache.size > CACHE_MAX) {
    const oldest = streamCache.keys().next().value;
    if (oldest) streamCache.delete(oldest);
  }
  while (idCache.size > CACHE_MAX) {
    const oldest = idCache.keys().next().value;
    if (oldest) idCache.delete(oldest);
  }
}

function fail(
  input: Metalflix4Input,
  stage: Metalflix4Stage,
  status: number,
  detail: string,
  searches: number,
): Metalflix4Result {
  failures += 1;
  lastAt = Date.now();
  trace({ slug: cleanSlug(input.slug) || slugify(input.title), stage, status });
  return {
    ok: false,
    url: "",
    id: 0,
    slug: cleanSlug(input.slug) || slugify(input.title),
    node: "",
    format: input.type === "series" ? "hls" : "mp4",
    status,
    detail,
    stage,
    cached: false,
    searches,
  };
}

async function resolveFresh(input: Metalflix4Input, config: ReturnType<typeof normalizeConfig>): Promise<Metalflix4Result> {
  const key = lookupKey(input);
  const known = idCache.get(key);

  let lookup: Lookup | null = known
    ? { id: known.id, title: known.title, year: known.year, searches: 0, status: 0 }
    : null;
  let searches = 0;

  if (!lookup) {
    const found = await findId(input, config.apiHost);
    searches = found.searches;
    if (!found.lookup) {
      return fail(
        input,
        "id",
        found.status,
        input.type === "series" ? "Série introuvable sur purstream" : "Film introuvable sur purstream",
        searches,
      );
    }
    lookup = found.lookup;
    idCache.set(key, {
      id: lookup.id,
      title: lookup.title,
      year: lookup.year,
      expires: Date.now() + ID_TTL,
    });
    purge();
  }

  const source = await sourceOf(lookup.id, input, config.apiHost);
  if (!source.url) return fail(input, "stream", source.status, source.detail, searches);

  let finalUrl = source.url;
  let status = source.status;
  if (source.format === "hls") {
    // Le CDN HLS bloque les requêtes du Worker ; il répond au navigateur.
    // On vérifie seulement l'hôte, sans télécharger la playlist ici.
    if (!hlsAllowed(source.url, config.hlsHost)) {
      return fail(input, "stream", 0, "Hôte HLS non autorisé", searches);
    }
  } else {
    const checked = await validate(source.url, config.cdnHost);
    if (!checked.ok) return fail(input, "range", checked.status, checked.detail, searches);
    finalUrl = checked.final;
    status = checked.status;
  }

  const slug = cleanSlug(input.slug) || `${slugify(input.title)}${lookup.year ? `-${lookup.year}` : ""}`;
  lastNode = nodeOf(finalUrl) || nodeOf(source.url);
  lastAt = Date.now();
  return {
    ok: true,
    url: finalUrl,
    id: lookup.id,
    slug,
    node: lastNode,
    format: source.format,
    status,
    detail: "",
    stage: "",
    cached: false,
    searches,
  };
}

/* ------------------------------------------------------------------ public -- */

/**
 * Résout un film (MP4) ou une série (HLS) purstream. `slug` peut contenir un
 * faux ID : l'ID est revérifié par la fiche, puis par la recherche. Le cache
 * de 30 minutes ne garde que des succès ; le mapping titre → ID survit 24 h.
 */
export async function resolveMetalflix4(
  input: Metalflix4Input,
  config: Metalflix4Config = {},
): Promise<Metalflix4Result> {
  const settings = normalizeConfig(config);
  const key = cacheKey(input);
  purge();

  const cached = streamCache.get(key);
  if (cached && cached.expires > Date.now()) {
    return { ...cached.value, cached: true, searches: 0 };
  }

  const running = pending.get(key);
  if (running) {
    const result = await running;
    return { ...result, cached: true, searches: 0 };
  }

  const job = (async () => {
    resolutions += 1;
    const result = await resolveFresh(input, settings);
    if (result.ok) {
      streamCache.set(key, { value: result, expires: Date.now() + CACHE_TTL });
      purge();
    }
    return result;
  })().finally(() => pending.delete(key));

  pending.set(key, job);
  return job;
}

/** Une signature morte se rejoue sans vider le mapping slug → ID. */
export function clearMetalflix4Cache(): void {
  streamCache.clear();
}

export function metalflix4Health(): Metalflix4Health {
  return {
    cacheSize: streamCache.size,
    ids: idCache.size,
    resolutions,
    failed: failures,
    lastNode,
    lastAt,
  };
}
