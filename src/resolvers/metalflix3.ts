/**
 * MetalFlix-3 — flux MP4 progressif de miaw.tv.
 *
 * Le module est autonome : aucun import du site, aucun React. Il tourne aussi
 * bien dans le Worker (`proxy/worker.js`) que dans Node, pour les contrôles.
 *
 * Particularité de la source : la fiche ne contient aucune URL de fichier. La
 * page `/film/<slug>/regarder` (film) ou `/series/<slug>/episode/<n>/saison/<n>`
 * (série) publie une liste de lecteurs, dont un jeton `blink` signé ; ce jeton
 * redirige vers le pool `pro<N>.<hôte>/…/<fichier>.mp4`, puis vers la même URL
 * signée `?ff=<horodatage>.<hmac>`. La signature expire : chaque lecture la
 * refait, et rien n'est gardé plus de 20 minutes.
 *
 * Règle d'or : la page `/regarder` fait foi. La reconstruction du nom de
 * fichier n'est qu'un secours quand le scraping ne donne rien. Aucun titre,
 * aucun identifiant et aucune URL de film n'est écrit ici.
 *
 * Toutes les fonctions publiques rendent un état : aucune ne jette.
 */

/* ------------------------------------------------------------------ types -- */

export interface Metalflix3Input {
  /** Slug miaw (`meteors-2025`). Facultatif : il est retrouvé par recherche. */
  slug?: string;
  title: string;
  originalTitle?: string;
  year?: number | null;
  /** Identifiant TMDB : sert à choisir la bonne fiche dans la recherche. */
  tmdbId?: number | string | null;
  /** Film ou série : miaw publie les deux, avec deux adresses différentes. */
  type?: "movie" | "series";
  /** Saison et épisode, pour une série. Ignorés pour un film. */
  season?: number | null;
  episode?: number | null;
}

export interface Metalflix3Result {
  ok: boolean;
  /** URL signée, vide en cas d'échec. Jamais journalisée. */
  url: string;
  /** Slug réellement utilisé (celui de l'appel ou celui trouvé). */
  slug: string;
  /** Nœud qui sert le fichier (`pro4`), vide en cas d'échec. */
  node: string;
  mode: "scraping" | "reconstruction" | "";
  /** Vrai si la voie scraping a été utilisée (réussie ou non). */
  scraped: boolean;
  triedNodes: string[];
  /** Dernier code HTTP amont (0 = réseau). */
  status: number;
  detail: string;
  cached: boolean;
}

export interface Metalflix3Health {
  cacheSize: number;
  resolutions: number;
  scraped: number;
  rebuilt: number;
  failed: number;
  lastNode: string;
  lastAt: number;
}

interface Hop {
  status: number;
  location: string;
  body: string;
}

/* ------------------------------------------------------------- constantes -- */

const MIAW = "https://miaw.tv";
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const TIMEOUT = 8000;
const ATTEMPTS = 3;
const BACKOFF = [1000, 3000, 7000];
/** Trois requêtes simultanées au plus vers miaw. */
const MAX_INFLIGHT = 3;
const MAX_HOPS = 7;

/** Signature d'un fichier du pool : pro<N>.<hôte>/(movies|series)/….mp4?ff=… */
const SIGNED = /https?:\/\/pro\d+\.[a-z0-9.-]+\/(?:movies|series)\/[^"'\s\\]+?\.mp4\?ff=[^"'\s\\&]+/i;
const SIGNED_ALL = new RegExp(SIGNED.source, "gi");
/** Le jeton du lecteur « blink » de miaw, seule source de l'URL signée. */
const BLINK = /https?:\/\/miaw\.tv\/api\/blink\/v\/[A-Za-z0-9._~-]+/gi;

const NODES = ["pro1", "pro2", "pro3", "pro4", "pro5", "pro6"];
const HOSTS = ["logistilla.website", "goliath.website"];

const CACHE_TTL = 20 * 60 * 1000;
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
  // Jamais d'URL signée dans les journaux : slug, code, nœuds, voie.
  console.warn("[metalflix3]", entry);
}

function strip(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function norm(value: string): string {
  return strip(value)
    .toLowerCase()
    .replace(/&/g, "et")
    .replace(/[^a-z0-9]/g, "");
}

/** Sørensen–Dice sur les bigrammes, pour reconnaître un nom de fichier. */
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

/** Les échappements JSON/HTML d'une page Next.js (`\/`, `\u0026`, `&amp;`). */
function unescapeUrl(value: string): string {
  return value
    .replace(/\\\//g, "/")
    .replace(/\\u0026/gi, "&")
    .replace(/&amp;/g, "&")
    .replace(/\\+$/, "");
}

function nodeOf(url: string): string {
  return /^https?:\/\/(pro\d+)\./i.exec(url)?.[1].toLowerCase() ?? "";
}

function sleepBackoff(attempt: number): Promise<void> {
  return sleep(BACKOFF[Math.min(attempt, BACKOFF.length - 1)]);
}

function fetchTimed(url: string, init: RequestInit, ms = TIMEOUT): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

/* --------------------------------------------------------------- limiteur -- */

let inflight = 0;
const waiting: (() => void)[] = [];

/** Trois requêtes miaw au plus ; les autres attendent leur tour. */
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

function miawHeaders(accept: string): Record<string, string> {
  return {
    "user-agent": UA,
    referer: `${MIAW}/`,
    accept,
    "accept-language": "fr-FR,fr;q=0.9",
  };
}

/** L'adresse de lecture : une fiche de film, ou un épisode de série. */
function watchPath(input: Metalflix3Input, slug: string): string {
  if (input.type === "series") {
    return `/series/${encodeURIComponent(slug)}/episode/${input.episode}/saison/${input.season}`;
  }
  return `/film/${encodeURIComponent(slug)}/regarder`;
}

/** Une page miaw, avec 3 tentatives et backoff sur 429 / 5xx. */
async function miawPage(path: string): Promise<Hop> {
  let last: Hop = { status: 0, location: "", body: "" };
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      const res = await withSlot(() =>
        fetchTimed(`${MIAW}${path}`, {
          redirect: "follow",
          headers: miawHeaders("text/html,application/xhtml+xml,application/json;q=0.9"),
          cache: "no-store",
        }),
      );
      last = { status: res.status, location: "", body: res.ok ? await res.text() : "" };
      if (res.ok) return last;
      if (res.status !== 429 && res.status < 500) return last;
    } catch {
      last = { status: 0, location: "", body: "" };
    }
    if (attempt < ATTEMPTS - 1) await sleepBackoff(attempt);
  }
  return last;
}

/**
 * Une redirection du jeton blink. `redirect: "manual"` est obligatoire : suivre
 * la chaîne téléchargerait le MP4 entier. Seul l'en-tête `Location` compte.
 */
async function miawHop(url: string): Promise<Hop> {
  let last: Hop = { status: 0, location: "", body: "" };
  const isMiaw = url.startsWith(MIAW);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    try {
      const call = () =>
        fetchTimed(url, { redirect: "manual", headers: miawHeaders("text/html,*/*"), cache: "no-store" });
      const res = await (isMiaw ? withSlot(call) : call());
      const location = res.headers.get("location") ?? "";
      last = { status: res.status, location, body: "" };
      await res.body?.cancel();
      if (res.status < 300 || res.status >= 400) return last;
      if (location) return last;
    } catch {
      last = { status: 0, location: "", body: "" };
    }
    if (isMiaw && attempt < ATTEMPTS - 1) await sleepBackoff(attempt);
    else break;
  }
  return last;
}

/* -------------------------------------------------------------- extraction -- */

/** Toutes les URL signées visibles dans un HTML (voie principale). */
function signedIn(html: string): string[] {
  const text = html.replace(/\\\//g, "/");
  const found: string[] = [];
  for (const match of text.matchAll(SIGNED_ALL)) {
    const url = unescapeUrl(match[0]);
    if (!found.includes(url)) found.push(url);
  }
  return found;
}

/** Tous les jetons blink de la page, dans l'ordre (VF d'abord). */
function blinkTokens(html: string): string[] {
  const text = html.replace(/\\\//g, "/");
  const tokens: string[] = [];
  for (const match of text.matchAll(BLINK)) {
    const url = unescapeUrl(match[0]);
    if (!tokens.includes(url)) tokens.push(url);
  }
  return tokens;
}

/** Suit la chaîne d'un jeton jusqu'à l'URL signée. */
async function signedFromToken(token: string, tried: Set<string>): Promise<string> {
  let url = token;
  for (let hop = 0; hop < MAX_HOPS; hop += 1) {
    const node = nodeOf(url);
    if (node) tried.add(node);
    const res = await miawHop(url);
    const next = res.location ? new URL(res.location, url).toString() : "";
    if (!next) return "";
    url = next;
    const signed = SIGNED.exec(url)?.[0];
    if (signed) return unescapeUrl(signed);
  }
  return "";
}

/**
 * Choisit la première URL dont le nom de fichier parle du film demandé ; à
 * défaut la première tout court. C'est ce qui évite de servir un autre film
 * quand la page publie plusieurs lecteurs.
 */
function pickSigned(urls: string[], input: Metalflix3Input): string[] {
  const wanted = [norm(input.title), norm(input.originalTitle ?? "")].filter(Boolean);
  if (!wanted.length || urls.length < 2) return urls;
  const scored = urls.map((url) => {
    const raw = /\/(?:movies|series)\/[^?]*?([^/?]+)\.mp4/i.exec(url)?.[1] ?? url;
    let name = raw;
    try {
      name = decodeURIComponent(raw);
    } catch {
      /* nom déjà lisible */
    }
    const file = norm(name);
    const score = Math.max(...wanted.map((title) => (file.includes(title) || title.includes(file) ? 1 : similarity(file, title))));
    return { url, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map((entry) => entry.url);
}

/** L'année de la fiche lue dans la page de lecture (méta du film). */
function pageYear(html: string): number {
  return Number(/"meta":\["(\d{4})"/.exec(html)?.[1] ?? /<title>[^<]*?(\d{4})[^<]*<\/title>/i.exec(html)?.[1] ?? 0);
}

/** Le titre que la page de lecture annonce, pour refuser une autre fiche. */
function pageTitle(html: string): string {
  return (
    /"value":\{"kind":"(?:movie|series)","title":"((?:[^"\\]|\\.)+)"/.exec(html)?.[1] ??
    /<title>[^<]*?Regarder\s+([^<·|]+)/i.exec(html)?.[1] ??
    ""
  ).replace(/\\"/g, '"');
}

/**
 * Ce que la page d'un épisode annonce : la portée (série + identifiant TMDB)
 * et le titre `S01E01` du document. C'est le contrôle anti-mauvais-épisode.
 */
function seriesPage(html: string): { kind: string; tmdbId: number; title: string; season: number; episode: number } {
  const scope = /\\?"scope\\?"\s*:\s*\{\\?"kind\\?"\s*:\s*\\?"(movie|series)\\?"\s*,\s*\\?"tmdbId\\?"\s*:\s*(\d+)/.exec(html);
  const head = /<title>([^<]*?)\s*S(\d{1,3})E(\d{1,4})/i.exec(html);
  return {
    kind: scope?.[1] ?? "",
    tmdbId: Number(scope?.[2] ?? 0),
    title: (head?.[1] ?? "").replace(/\s*[·|].*$/, "").trim(),
    season: Number(head?.[2] ?? 0),
    episode: Number(head?.[3] ?? 0),
  };
}

/** Refuse une page qui ne parle pas de la série et de l'épisode demandés. */
function seriesProblem(html: string, input: Metalflix3Input): string {
  const page = seriesPage(html);
  if (page.kind && page.kind !== "series") return "fiche d'un film";
  if (page.tmdbId && input.tmdbId && page.tmdbId !== Number(input.tmdbId)) {
    return `identifiant différent (${page.tmdbId})`;
  }
  // L'identifiant TMDB est le signal le plus fort : un titre localisé ne doit
  // pas faire refuser la bonne fiche.
  const sameId = page.tmdbId > 0 && input.tmdbId != null && page.tmdbId === Number(input.tmdbId);
  if (!sameId) {
    if (!page.title) return "titre de la série illisible";
    const wanted = [norm(input.title), norm(input.originalTitle ?? "")].filter(Boolean);
    const score = wanted.length ? Math.max(...wanted.map((title) => similarity(norm(page.title), title))) : 0;
    if (score < 0.6) return `titre différent (${page.title})`;
  }
  if (page.season && page.episode && (page.season !== input.season || page.episode !== input.episode)) {
    return `épisode différent (S${page.season}E${page.episode})`;
  }
  return "";
}

/* --------------------------------------------------- recherche du slug -- */

interface SearchHit {
  id?: number;
  slug?: string;
  title?: string;
  originalTitle?: string;
  year?: number;
  kind?: string;
  available?: boolean;
}

/**
 * Retrouve le slug miaw d'un film quand l'appelant ne le fournit pas (ou quand
 * le sien est mort). L'identifiant TMDB tranche : aucun titre n'est codé ici.
 */
/** Le texte de recherche : accents et ponctuation retirés, mots séparés. */
function searchTerm(value: string): string {
  return strip(value)
    .replace(/[^A-Za-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

async function findSlug(input: Metalflix3Input): Promise<string> {
  const terms = [...new Set([input.title, input.originalTitle].map((value) => searchTerm(value ?? "")).filter((term) => term.length >= 2))];
  for (const term of terms) {
    const page = await miawPage(`/api/search?q=${encodeURIComponent(term)}`);
    if (page.status !== 200 || !page.body) continue;
    let hits: SearchHit[] = [];
    try {
      const data = JSON.parse(page.body) as { data?: { titles?: SearchHit[] } };
      hits = data.data?.titles ?? [];
    } catch {
      continue;
    }
    const all = hits.filter((hit) =>
      hit.slug && (input.type === "series" ? hit.kind === "series" : hit.kind !== "series"),
    );
    const available = all.filter((hit) => hit.available !== false);
    const movies = available.length ? available : all;
    if (!movies.length) continue;

    const tmdb = input.tmdbId == null ? 0 : Number(input.tmdbId);
    const byId = tmdb ? movies.find((hit) => Number(hit.id) === tmdb) : undefined;
    if (byId?.slug) return byId.slug;

    const wanted = norm(input.title);
    const termsNorm = [wanted, norm(input.originalTitle ?? "")].filter(Boolean);
    const near = (hit: SearchHit) =>
      !input.year || !hit.year || Math.abs(hit.year - input.year) <= 1;
    const exact = movies.find(
      (hit) =>
        near(hit) &&
        termsNorm.some((title) => title === norm(hit.title ?? "") || title === norm(hit.originalTitle ?? "")),
    );
    if (exact?.slug) return exact.slug;

    // Même film, identifiant TMDB différent d'une base à l'autre : le titre et
    // l'année tranchent, puis la ressemblance.
    const close = movies.find((hit) => {
      if (!near(hit)) return false;
      const score = Math.max(
        ...termsNorm.map((title) =>
          Math.max(similarity(title, norm(hit.title ?? "")), similarity(title, norm(hit.originalTitle ?? ""))),
        ),
      );
      return score >= 0.82;
    });
    if (close?.slug) return close.slug;
  }
  return "";
}

/* --------------------------------------------------------- reconstruction -- */

function titleCase(value: string): string {
  return value.toLowerCase().replace(/(^|[\s-])(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase());
}

function arabicNumerals(value: string): string {
  return value.replace(/\b(viii|vii|iii|vi|iv|ix|ii|v|x)\b/gi, (word) => ROMAN[word.toLowerCase()] ?? word);
}

/**
 * Tous les noms de fichier plausibles pour un film : accents retirés,
 * apostrophes et deux-points supprimés, espaces et ponctuation en tirets,
 * casse d'origine / Title-Case / minuscules, année ou pas, chiffres romains en
 * chiffres arabes.
 */
function candidates(input: Metalflix3Input): string[] {
  const bases = new Set<string>();
  for (const raw of [input.title, input.originalTitle].filter((value): value is string => Boolean(value?.trim()))) {
    for (const apostrophe of ["", "-"]) {
      for (const colon of ["", "-"]) {
        let text = strip(raw).replace(/[’']/g, apostrophe).replace(/[:]/g, colon);
        text = arabicNumerals(text)
          .replace(/[^A-Za-z0-9\s-]/g, " ")
          .replace(/\s+/g, " ")
          .trim()
          .replace(/\s/g, "-")
          .replace(/-+/g, "-")
          .replace(/^-|-$/g, "");
        if (!text) continue;
        bases.add(text);
        bases.add(titleCase(text));
        bases.add(text.toLowerCase());
      }
    }
  }
  const names = new Set<string>();
  for (const base of bases) {
    names.add(base);
    if (input.year) names.add(`${base}-${input.year}`);
  }
  return [...names].slice(0, 24);
}

/**
 * Dernier recours : tester le fichier reconstruit sur chaque nœud. Un candidat
 * ne compte que si le serveur répond 200, `video/mp4`, et plus de 1 Mo.
 */
async function rebuild(input: Metalflix3Input, tried: Set<string>, preferred: string): Promise<string> {
  const names = candidates(input);
  const order = preferred ? [preferred, ...NODES.filter((node) => node !== preferred)] : NODES;
  for (const name of names) {
    for (const node of order) {
      for (const host of HOSTS) {
        tried.add(node);
        const url = `https://${node}.${host}/movies/${encodeURIComponent(name)}.mp4`;
        try {
          const res = await fetchTimed(url, {
            method: "HEAD",
            redirect: "follow",
            headers: { "user-agent": UA, referer: `${MIAW}/` },
          });
          const length = Number(res.headers.get("content-length") ?? 0);
          const type = res.headers.get("content-type") ?? "";
          await res.body?.cancel();
          if (res.status === 200 && /video\/mp4/i.test(type) && length > 1_000_000) return res.url || url;
        } catch {
          /* nœud mort ou nom absent : le suivant */
        }
      }
    }
  }
  return "";
}

/* -------------------------------------------------------------- validation -- */

/** Une requête Range de 1 Kio : 206 (ou 200) avant de servir le fichier. */
async function validates(url: string): Promise<boolean> {
  try {
    const res = await fetchTimed(url, {
      redirect: "follow",
      headers: { "user-agent": UA, referer: `${MIAW}/`, range: "bytes=0-1023", accept: "*/*" },
      cache: "no-store",
    });
    const type = res.headers.get("content-type") ?? "";
    const valid = (res.status === 206 || res.status === 200) && (!type || /video\/mp4|octet-stream/i.test(type));
    await res.body?.cancel();
    return valid;
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ cache -- */

interface CacheEntry {
  at: number;
  result: Metalflix3Result;
}

const cache = new Map<string, CacheEntry>();
const running = new Map<string, Promise<Metalflix3Result>>();
let lastNode = "";

const stats: Metalflix3Health = {
  cacheSize: 0,
  resolutions: 0,
  scraped: 0,
  rebuilt: 0,
  failed: 0,
  lastNode: "",
  lastAt: 0,
};

function normalizeInput(raw: Metalflix3Input): Metalflix3Input {
  const year = raw.year == null || raw.year === ("" as unknown) ? 0 : Number(raw.year);
  const season = raw.season == null ? 0 : Number(raw.season);
  const episode = raw.episode == null ? 0 : Number(raw.episode);
  return {
    slug: raw.slug == null ? "" : String(raw.slug).trim(),
    title: raw.title == null ? "" : String(raw.title),
    originalTitle: raw.originalTitle == null ? "" : String(raw.originalTitle),
    year: Number.isFinite(year) && year > 0 ? year : null,
    tmdbId: raw.tmdbId == null ? null : String(raw.tmdbId),
    type: raw.type === "series" ? "series" : "movie",
    season: Number.isFinite(season) && season > 0 ? Math.trunc(season) : 1,
    episode: Number.isFinite(episode) && episode > 0 ? Math.trunc(episode) : 1,
  };
}

function cacheKey(input: Metalflix3Input): string {
  const base = input.slug?.trim() || String(input.tmdbId ?? "") || norm(input.title);
  return input.type === "series" ? `series:${base}:s${input.season}e${input.episode}` : `movie:${base}`;
}

function purge(): void {
  while (cache.size > CACHE_MAX) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (!oldest) break;
    cache.delete(oldest[0]);
  }
  stats.cacheSize = cache.size;
}

function failure(slug: string, tried: Set<string>, scraped: boolean, status: number, detail: string): Metalflix3Result {
  stats.failed += 1;
  stats.lastAt = Date.now();
  trace({ slug, status, triedNodes: [...tried], mode: scraped ? "scraping" : "reconstruction", ok: false });
  return {
    ok: false,
    url: "",
    slug,
    node: "",
    mode: scraped ? "scraping" : "reconstruction",
    scraped,
    triedNodes: [...tried],
    status,
    detail,
    cached: false,
  };
}

/* -------------------------------------------------------------- résolution -- */

async function scrape(input: Metalflix3Input, slug: string, tried: Set<string>): Promise<{ url: string; status: number }> {
  const page = await miawPage(watchPath(input, slug));
  if (page.status !== 200) return { url: "", status: page.status };

  if (input.type === "series") {
    const problem = seriesProblem(page.body, input);
    if (problem) {
      trace({ slug, status: 409, detail: problem, type: "series", season: input.season, episode: input.episode });
      return { url: "", status: 409 };
    }
  } else {
    const year = pageYear(page.body);
    if (input.year && year && Math.abs(year - input.year) > 1) {
      // Fiche d'un autre film : on ne sert rien d'elle.
      return { url: "", status: 409 };
    }

    const shown = pageTitle(page.body);
    const wanted = [norm(input.title), norm(input.originalTitle ?? "")].filter(Boolean);
    if (shown && wanted.length && Math.max(...wanted.map((title) => similarity(norm(shown), title))) < 0.6) {
      return { url: "", status: 409 };
    }
  }

  const direct = pickSigned(signedIn(page.body), input);
  for (const url of direct) {
    if (await validates(url)) return { url, status: 200 };
  }

  for (const token of blinkTokens(page.body).slice(0, 4)) {
    const signed = await signedFromToken(token, tried);
    if (signed && (await validates(signed))) return { url: signed, status: 200 };
  }

  return { url: "", status: direct.length ? 502 : 404 };
}

async function run(input: Metalflix3Input): Promise<Metalflix3Result> {
  const tried = new Set<string>();
  let slug = input.slug?.trim() ?? "";
  let lastStatus = 0;
  let scrapedPage = false;

  // 1. La page /regarder fait foi.
  if (slug) {
    scrapedPage = true;
    const scraped = await scrape(input, slug, tried);
    lastStatus = scraped.status;
    if (scraped.url) return success(input, slug, scraped.url, "scraping", tried, scraped.status);
  }

  // 2. Le slug fourni est faux ou mort : la recherche miaw en donne un autre.
  const found = await findSlug({ ...input, slug });
  if (found && found !== slug) {
    scrapedPage = true;
    const scraped = await scrape(input, found, tried);
    lastStatus = scraped.status || lastStatus;
    if (scraped.url) return success(input, found, scraped.url, "scraping", tried, scraped.status);
    slug = found;
  }
  // 3. Reconstruction du nom de fichier, testée sur pro1 → pro6. Les séries
  // n'ont pas de nom de fichier devinable : leur page d'épisode fait foi.
  if (input.type === "movie") {
    const rebuilt = await rebuild(input, tried, lastNode);
    if (rebuilt && (await validates(rebuilt))) {
      return success(input, slug, rebuilt, "reconstruction", tried, 200);
    }
  }

  return failure(
    slug,
    tried,
    scrapedPage,
    lastStatus,
    input.type === "series" ? "Aucun flux MP4 lisible pour cet épisode" : "Aucun flux MP4 lisible pour ce film",
  );
}

function success(
  input: Metalflix3Input,
  slug: string,
  url: string,
  mode: "scraping" | "reconstruction",
  tried: Set<string>,
  status: number,
): Metalflix3Result {
  const node = nodeOf(url);
  if (node) lastNode = node;
  stats.resolutions += 1;
  if (mode === "scraping") stats.scraped += 1;
  else stats.rebuilt += 1;
  stats.lastNode = lastNode;
  stats.lastAt = Date.now();
  const result: Metalflix3Result = {
    ok: true,
    url,
    slug: slug || String(input.tmdbId ?? "") || norm(input.title),
    node,
    mode,
    scraped: mode === "scraping",
    triedNodes: [...tried],
    status,
    detail: "",
    cached: false,
  };
  return result;
}

/**
 * Résout la lecture d'un film ou d'un épisode. Le cache de 20 minutes ne garde
 * que des succès : une URL signée expirée ne doit jamais resservir. Un même
 * slug (et le même épisode) ne déclenche qu'une résolution à la fois, même sous
 * plusieurs appels simultanés.
 */
export async function resolveMetalflix3(raw: Metalflix3Input): Promise<Metalflix3Result> {
  const input = normalizeInput(raw);
  const key = cacheKey(input);
  const cached = cache.get(key);
  if (cached && Date.now() - cached.at < CACHE_TTL) {
    return { ...cached.result, cached: true };
  }

  const pending = running.get(key);
  if (pending) return pending;

  const job = run(input)
    .then((result) => {
      if (result.ok) {
        cache.set(key, { at: Date.now(), result });
        purge();
      }
      return result;
    })
    .catch((error: unknown) =>
      failure(
        input.slug ?? "",
        new Set(),
        true,
        0,
        `Erreur inattendue du resolver (${error instanceof Error ? error.message : "inconnue"})`,
      ),
    );

  running.set(key, job);
  void job.finally(() => running.delete(key));
  return job;
}

/** État courant : tailles, compteurs, dernier nœud utile. */
export function metalflix3Health(): Metalflix3Health {
  return { ...stats, cacheSize: cache.size, lastNode };
}

/** Vide le cache (contrôles, ou changement de source). */
export function clearMetalflix3Cache(): void {
  cache.clear();
  lastNode = "";
  stats.cacheSize = 0;
}
