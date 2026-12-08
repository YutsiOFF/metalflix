/**
 * MetalFlix-2 — provider de lecture Zagziv.
 *
 * Ce module est volontairement autonome : aucun import du reste de l'application
 * (pas de catalogue, pas de Moviez, pas de React). Tout le réseau de la source
 * est ici, ce qui permet de remplacer le fournisseur sans toucher au lecteur.
 *
 * Particularité de la source : l'URL de lecture n'est pas prévisible. Il faut
 * ouvrir la fiche du film pour y lire l'iframe du lecteur, suivre sa redirection
 * vers le moteur (`vrodaz.com` / `sharecloudy.com` / `dotrab.com`, trois
 * domaines du même moteur), puis lire dans cette page la playlist HLS du film.
 * Le hash final n'appartient qu'à un film.
 *
 * Deux identifiants par film :
 *   - `id`     (API)      → métadonnées seulement ;
 *   - `url_id` (dans `link`, dernier segment) → seul identifiant qui produit le
 *     flux. Il vient de `src/data/zagziv.json`, jamais recalculé.
 *
 * La playlist HLS est lue nous-mêmes (le moteur l'ouvre en CORS `*`) : le film
 * est donc joué dans notre `<video>`, avec notre barre, notre reprise de
 * position et notre enregistrement de progression — l'iframe du moteur reste le
 * repli quand aucune playlist n'est publiée.
 *
 * Le domaine du site est configurable (`VITE_ZAGZIV_ORIGIN`, `..._TENANT`,
 * `..._SITE`) : un changement de nom ne demande aucune modification du lecteur,
 * et l'index ne stocke que des `url_id`, pas des URL complètes.
 *
 * Toutes les fonctions publiques rendent un état : aucune ne jette, une panne de
 * la source ne doit jamais casser la page film.
 */

/* ------------------------------------------------------------------ types -- */

export type ProviderState = "ok" | "expired" | "blocked" | "mismatch" | "unreachable";

export interface PlaybackFilm {
  /** Identifiant TMDB côté MetalFlix (métadonnées seulement). */
  id: number;
  title: string;
  year?: number | null;
  poster?: string;
}

export interface ZagFilm {
  url_id: string;
  title: string;
  year: number | null;
  poster: string;
}

export interface Resolution {
  /** URL finale du lecteur, montée dans notre iframe. Vide hors `ok`. */
  embed_url: string;
  /** Playlist HLS du film, quand la page du moteur la publie. */
  stream_url: string;
  /** La playlist autorise notre origine : elle se lit sans relais. */
  stream_cors: boolean;
  /** Origine à présenter au fichier quand il exige un référent d'intégration. */
  embed_origin: string;
  hash: string;
  host: string;
  status: ProviderState;
  url_id: string;
  /** Explication lisible d'un état non `ok`. */
  detail: string;
  /** Horodatage de la résolution (ms). */
  at: number;
}

export interface ProviderHealth {
  state: "idle" | "ok" | "degraded" | "down";
  lastState: ProviderState | "idle";
  lastAt: number;
  /** Durées des dernières résolutions (ms). */
  latencies: number[];
  ok: number;
  failed: number;
  indexSize: number;
}

interface Trace {
  url_id?: string;
  step: string;
  status?: number;
  host?: string;
  ms: number;
  state: ProviderState | "ok";
}

/* ------------------------------------------------------------- constantes -- */

const ENV = (import.meta.env ?? {}) as Record<string, string | undefined>;

/**
 * Le site peut changer de nom : l'origine vient de l'environnement, et les deux
 * variantes connues sont essayées à tour de rôle. Seul le domaine change, les
 * `url_id` de l'index restent valables.
 */
const CONFIG = {
  origin: (ENV.VITE_ZAGZIV_ORIGIN ?? "https://zagziv.com").replace(/\/+$/, ""),
  tenant: ENV.VITE_ZAGZIV_TENANT ?? "65b2ee4",
  site: ENV.VITE_ZAGZIV_SITE ?? "zagziv",
};

const ORIGINS = [...new Set([CONFIG.origin, "https://zagziv.com", "https://www.zagziv.com"])];

/** Trois domaines, un seul moteur : interchangeables, à bascule automatique. */
const EMBED_HOSTS = ["vrodaz.com", "sharecloudy.com", "dotrab.com"];
const EMBED_URL = /^https:\/\/([a-z0-9.-]+)\/iframe\/([A-Za-z0-9]+)\/?$/i;
const HLS_URL = /https:\/\/[^\s"'\\<>]+\.m3u8[^\s"'\\<>]*/i;

/** Le hash du lecteur est volatil : au-delà, il ne vaut plus rien. */
const HASH_TTL = 30 * 60 * 1000;
/** Une résolution identique dans la même minute ne se refait pas. */
const FICHE_TTL = 5 * 60 * 1000;

const TIMEOUT = 9000;
const BACKOFF = [1000, 4000, 9000];
/** Maximum 5 requêtes simultanées sur le site. */
const MAX_INFLIGHT = 5;
/** 400–600 ms entre deux départs de requête. */
const GAP = 500;

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/* -------------------------------------------------------------- utilitaires -- */

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

function trace(entry: Trace) {
  // Journal structuré : url_id, étape, code HTTP, host, durée, état final.
  console.info("[metalflix2]", entry);
}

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

/**
 * La clé de rapprochement, identique à celle de `scripts/build-zagziv.mjs` :
 * accents, ponctuation et guillemets retirés, « & » lu « et », numéros de suite
 * en chiffres (« Bad Boys II » = « Bad Boys 2 »). Sans cette dernière règle,
 * « Retour vers le futur II » et « … III » se ressemblaient trop.
 */
export function normTitle(value: string): string {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "et")
    .replace(/\b1(?:ere|re)\b/g, "1")
    .replace(/\b(\d)(?:eme|e)\b/g, "$1")
    .replace(/\b(viii|vii|iii|vi|iv|ix|ii|v|x)\b/g, (word) => ROMAN[word])
    .replace(/[^a-z0-9]/g, "");
}

/** « Film (2026) » → « Film » : l'année a son propre champ. */
function baseTitle(value: string): string {
  return normTitle(String(value ?? "").replace(/\s*\(\d{4}\)\s*$/, ""));
}

const ARTICLES = /^(the|a|an|le|la|les|un|une|des|du|de|el|los|las|il|lo|der|die|das|een|het)/;
const looseTitle = (value: string) => baseTitle(value).replace(ARTICLES, "");

/** Sørensen–Dice sur les bigrammes : robuste aux mots courts et aux coquilles. */
export function similarity(a: string, b: string): number {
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

/** Le nom de fichier TMDB d'une affiche, seule partie comparable entre les deux sources. */
function posterHash(url: string | undefined): string {
  const match = /\/([A-Za-z0-9]+)\.(?:jpg|jpeg|png|webp)$/i.exec(String(url ?? "").trim());
  return match ? match[1] : "";
}

function clean(value: string): string {
  return value
    .replace(/<[^>]*>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/* --------------------------------------------------------------- limiteur -- */

let inflight = 0;
let lastStart = 0;

/** 5 requêtes au plus, 500 ms entre deux départs. */
async function schedule<T>(job: () => Promise<T>): Promise<T> {
  while (inflight >= MAX_INFLIGHT) await sleep(50);
  const gap = GAP - (Date.now() - lastStart);
  if (gap > 0) await sleep(gap);
  while (inflight >= MAX_INFLIGHT) await sleep(50);
  inflight += 1;
  lastStart = Date.now();
  try {
    return await job();
  } finally {
    inflight -= 1;
  }
}

function timedFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  return fetch(url, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

/**
 * L'origine qui répond, une fois par session. Un site qui change de nom se
 * déclare par `VITE_ZAGZIV_ORIGIN`, sans reconstruire l'index (il ne contient
 * que des `url_id`).
 */
let originPromise: Promise<string> | null = null;

function origin(): Promise<string> {
  if (originPromise) return originPromise;
  originPromise = (async () => {
    for (const candidate of ORIGINS) {
      try {
        const probe = `${candidate}/${CONFIG.tenant}/api_films.php?offset=0&limit=1&folder=${CONFIG.tenant}&pr=${CONFIG.site}`;
        const res = await timedFetch(probe, { headers: { accept: "application/json" }, cache: "no-store" });
        if (res.ok) return candidate;
      } catch {
        /* domaine mort : on essaie le suivant */
      }
    }
    return CONFIG.origin;
  })();
  return originPromise;
}

interface Grab {
  state: ProviderState | "ok";
  status: number;
  body: string;
  url: string;
}

/**
 * Une requête texte avec trois tentatives (1 s / 4 s / 9 s). Un 403 ou un 503
 * qui persiste est un « blocked » : on ne boucle pas.
 */
async function grab(url: string, init: RequestInit, urlId?: string, step = "fetch"): Promise<Grab> {
  const started = Date.now();
  let lastStatus = 0;
  let lastState: ProviderState = "unreachable";

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await schedule(() => timedFetch(url, init));
      lastStatus = res.status;
      if (res.ok) {
        const body = await res.text();
        trace({ url_id: urlId, step, status: res.status, ms: Date.now() - started, state: "ok" });
        return { state: "ok", status: res.status, body, url: res.url || url };
      }
      if (res.status === 403) lastState = "blocked";
      else if (res.status === 404 || res.status === 410) lastState = "expired";
      else if (res.status === 503) lastState = "blocked";
      else lastState = "unreachable";
      // Un 404/410 ne s'améliore pas en réessayant.
      if (lastState === "expired") break;
    } catch {
      lastState = "unreachable";
    }
    if (attempt < 2) await sleep(BACKOFF[attempt]);
  }

  trace({ url_id: urlId, step, status: lastStatus, ms: Date.now() - started, state: lastState });
  return { state: lastState, status: lastStatus, body: "", url };
}

/* ------------------------------------------------------------------ index -- */

type Row = [string, string, number | null, string];

interface Index {
  byId: Map<string, ZagFilm>;
  byYear: Map<string, ZagFilm>;
  byTitle: Map<string, ZagFilm | null>;
  byLoose: Map<string, ZagFilm | null>;
  size: number;
}

interface IndexFile {
  films?: Row[];
  ids?: Record<string, string>;
}

let indexPromise: Promise<Index> | null = null;

/**
 * L'index est monté au premier usage du provider : il ne pèse pas sur l'accueil.
 *
 * `ids` est le rapprochement fait hors ligne entre notre catalogue et le leur
 * (`scripts/build-zagziv.mjs`) : titre français, titre original, articles et
 * numéros de suite. Le lecteur lit donc l'identifiant TMDB, et les tables de
 * titres ne servent plus que de filet pour un film ajouté depuis.
 */
function loadIndex(): Promise<Index> {
  if (indexPromise) return indexPromise;
  indexPromise = import("../data/zagziv.json")
    .then((module) => {
      const raw = (module.default ?? {}) as unknown as IndexFile | Row[];
      const rows: Row[] = Array.isArray(raw) ? raw : raw.films ?? [];
      const ids = Array.isArray(raw) ? {} : raw.ids ?? {};

      const byUrl = new Map<string, ZagFilm>();
      const byYear = new Map<string, ZagFilm>();
      const byTitle = new Map<string, ZagFilm | null>();
      const byLoose = new Map<string, ZagFilm | null>();

      for (const [urlId, title, year, poster] of rows) {
        if (!urlId || !title) continue;
        const film: ZagFilm = { url_id: urlId, title, year: year ?? null, poster: poster ?? "" };
        byUrl.set(urlId, film);
        byYear.set(`${normTitle(title)}|${year ?? ""}`, film);
        const key = baseTitle(title);
        // Deux films du même nom sans année : ambigu, on ne devine pas.
        byTitle.set(key, byTitle.has(key) ? null : film);
        const loose = looseTitle(title);
        if (loose) byLoose.set(loose, byLoose.has(loose) ? null : film);
      }

      const byId = new Map<string, ZagFilm>();
      for (const [id, urlId] of Object.entries(ids)) {
        const film = byUrl.get(urlId);
        if (film) byId.set(id, film);
      }

      stats.indexSize = rows.length;
      return { byId, byYear, byTitle, byLoose, size: rows.length };
    })
    .catch((error: unknown) => {
      indexPromise = null;
      throw error;
    });
  return indexPromise;
}

/** Le film Zagziv correspondant, ou null. Identifiant d'abord, titres ensuite. */
async function findFilm(film: PlaybackFilm): Promise<ZagFilm | null> {
  const index = await loadIndex();
  const known = index.byId.get(String(film.id));
  if (known) return known;

  const key = baseTitle(film.title);
  if (!key) return null;
  const exact = index.byYear.get(`${key}|${film.year ?? ""}`);
  if (exact) return exact;
  const titled = index.byTitle.get(key);
  if (titled) return titled;
  const loose = index.byLoose.get(looseTitle(film.title));
  if (loose) return loose;

  // Dernier recours : le titre le plus proche de la même année, sans ambiguïté.
  let best: ZagFilm | null = null;
  let score = 0;
  let tie = false;
  for (const row of index.byYear.values()) {
    if (film.year && row.year && row.year !== film.year) continue;
    const value = Math.max(similarity(key, baseTitle(row.title)), similarity(key, looseTitle(row.title)));
    if (value > score + 0.0001) {
      best = row;
      score = value;
      tie = false;
    } else if (Math.abs(value - score) < 0.0001) {
      tie = true;
    }
  }
  return !tie && score >= 0.92 ? best : null;
}

/** `supports(film)` : vrai si le film a un `url_id` chez Zagziv. */
export async function loadSupports(film: PlaybackFilm): Promise<boolean> {
  try {
    return Boolean(await findFilm(film));
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ cache -- */

interface CacheEntry {
  at: number;
  result: Resolution;
}

const cache = new Map<string, CacheEntry>();
const ficheCache = new Map<string, { at: number; html: string; src: string }>();

/* -------------------------------------------------------------- extraction -- */

const PLAYER_BLOCK = /id=["']film-player["'][\s\S]{0,12000}?<iframe[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i;
const ANY_IFRAME = /<iframe[^>]*?\bsrc\s*=\s*["']([^"']+)["']/gi;
const IGNORED = /(image\.tmdb\.org|google\.|facebook\.|cloudflareinsights)/i;
const DETAIL_TITLE = /class=["'][^"']*\bfilm-detail-title\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i;
const DETAIL_POSTER = /class=["'][^"']*\bfilm-detail-poster\b[^"']*["'][\s>][\s\S]{0,600}?<img[^>]*?\bsrc\s*=\s*["']([^"']+)["']/i;
const DOC_TITLE = /<title[^>]*>([\s\S]*?)<\/title>/i;

/** Le premier `<iframe>` du lecteur, celui qui porte le flux. */
function extractEmbed(html: string): string {
  const block = PLAYER_BLOCK.exec(html)?.[1];
  if (block && !IGNORED.test(block)) return block;
  ANY_IFRAME.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ANY_IFRAME.exec(html))) {
    if (!IGNORED.test(match[1])) return match[1];
  }
  return "";
}

/** La playlist HLS publiée par la page du moteur, quand il y en a une. */
function extractStream(html: string): string {
  const found = HLS_URL.exec(html)?.[0] ?? "";
  return found && found.startsWith("https://") ? found.replace(/\\\//g, "/") : "";
}

function ficheTitle(html: string): string {
  const detail = DETAIL_TITLE.exec(html)?.[1];
  if (detail) {
    const text = clean(detail).replace(/\s*\(\d{4}\)\s*$/, "");
    if (text) return text;
  }
  const doc = DOC_TITLE.exec(html)?.[1] ?? "";
  return clean(doc).replace(/^zagziv\s*[-–—]\s*/i, "").replace(/\s*\(\d{4}\)\s*$/, "");
}

/**
 * Suit la redirection du lecteur. Un navigateur ne peut pas lire l'en-tête
 * `Location` d'une réponse non suivie (elle est opaque) : on demande donc la
 * même URL en suivant les redirections, et `response.url` donne la cible finale.
 * Node, lui, lit `Location` directement — le test hors navigateur s'en sert.
 */
async function followEmbed(src: string, urlId: string): Promise<{ finalUrl: string; status: number }> {
  let url: string;
  try {
    url = new URL(src, CONFIG.origin).toString();
  } catch {
    return { finalUrl: src, status: 0 };
  }
  try {
    const manual = await timedFetch(url, { redirect: "manual", headers: { accept: "text/html" }, cache: "no-store" });
    const location = manual.headers.get("location");
    if (location) {
      const finalUrl = new URL(location, url).toString();
      trace({ url_id: urlId, step: "redirect", status: manual.status, host: new URL(finalUrl).hostname, ms: 0, state: "ok" });
      return { finalUrl, status: manual.status };
    }
    if (manual.ok && manual.url) return { finalUrl: manual.url, status: manual.status };
  } catch {
    /* on tente la version suiveuse */
  }
  try {
    const followed = await timedFetch(url, { redirect: "follow", headers: { accept: "text/html" }, cache: "no-store" });
    return { finalUrl: followed.url || url, status: followed.status };
  } catch {
    return { finalUrl: url, status: 0 };
  }
}

/** Une playlist lisible depuis notre origine : un simple GET le dit. */
async function allowsCors(url: string): Promise<boolean> {
  try {
    const res = await timedFetch(url, { headers: { accept: "application/vnd.apple.mpegurl,*/*" }, cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}

function embedOf(value: string): { hash: string; host: string } | null {
  const match = EMBED_URL.exec(value);
  if (!match) return null;
  const host = match[1].toLowerCase();
  if (!EMBED_HOSTS.includes(host)) return null;
  return { hash: match[2], host };
}

interface Working {
  host: string;
  url: string;
  html: string;
}

/** Vérifie que le moteur répond encore, sur un autre domaine si besoin. */
async function pickWorkingHost(hash: string, preferred: string, urlId: string): Promise<Working | null> {
  const order = [preferred, ...EMBED_HOSTS.filter((host) => host !== preferred)];
  for (const host of order) {
    const candidate = `https://${host}/iframe/${hash}`;
    try {
      const res = await timedFetch(candidate, { redirect: "follow", headers: { accept: "text/html" }, cache: "no-store" });
      const next = embedOf(res.url || candidate);
      if (res.ok && next) {
        const html = await res.text();
        trace({ url_id: urlId, step: "host", status: res.status, host: next.host, ms: 0, state: "ok" });
        return { host: next.host, url: res.url || candidate, html };
      }
      if (res.status === 403 || res.status === 503) {
        trace({ url_id: urlId, step: "host", status: res.status, host, ms: 0, state: "blocked" });
        continue;
      }
    } catch {
      /* domaine injoignable : on essaie le suivant */
    }
  }
  return null;
}

/* ------------------------------------------------------ contrôle du film -- */

/**
 * Un flux n'est rendu que s'il parle bien du film demandé : titre comparable à
 * la fiche, année présente, affiche enregistrée identique. Un échec = `mismatch`,
 * et aucune URL n'est publiée.
 */
function validate(html: string, film: PlaybackFilm, zag: ZagFilm): string {
  const page = ficheTitle(html);
  const ours = baseTitle(film.title);
  const score = Math.max(similarity(ours, baseTitle(page)), similarity(ours, baseTitle(zag.title)));
  if (score < 0.8) return `titre différent (${page || "inconnu"}, score ${score.toFixed(2)})`;

  // L'année de sortie varie d'une base à l'autre (festival, ressortie) : celle
  // de la fiche, la nôtre, ou leur voisine immédiate fait foi. Une fiche d'un
  // autre film, elle, n'en contient aucune.
  const years = [film.year, zag.year].filter((year): year is number => typeof year === "number" && year > 0);
  const dated = years.some((year) =>
    [year - 1, year, year + 1].some((candidate) => new RegExp(`\\b${candidate}\\b`).test(html)),
  );
  if (years.length && !dated) return `année ${years[0]} absente de la fiche`;

  // L'affiche de la fiche doit être celle enregistrée pour ce url_id : une fiche
  // qui a changé d'affiche est une fiche qui a changé de film.
  const shown = posterHash(DETAIL_POSTER.exec(html)?.[1] ?? "");
  if (zag.poster && shown && shown !== zag.poster) return "affiche différente de celle enregistrée";

  return "";
}

/* -------------------------------------------------------------- résolution -- */

function failed(status: ProviderState, urlId: string, detail: string, started: number, hash = "", host = ""): Resolution {
  stats.failed += 1;
  stats.lastState = status;
  stats.lastAt = Date.now();
  stats.state = status === "mismatch" || status === "expired" ? "degraded" : "down";
  trace({ url_id: urlId, step: "resolve", ms: Date.now() - started, state: status, host: host || undefined });
  return {
    embed_url: "",
    stream_url: "",
    stream_cors: false,
    embed_origin: "",
    hash,
    host,
    status,
    url_id: urlId,
    detail,
    at: Date.now(),
  };
}

const stats: ProviderHealth = {
  state: "idle",
  lastState: "idle",
  lastAt: 0,
  latencies: [],
  ok: 0,
  failed: 0,
  indexSize: 0,
};

async function resolveOnline(film: PlaybackFilm, zag: ZagFilm, started: number): Promise<Resolution> {
  const urlId = zag.url_id;
  const base = await origin();
  const ficheUrl = `${base}/${CONFIG.tenant}/b/${CONFIG.site}/${urlId}`;

  const known = ficheCache.get(urlId);
  let html = "";
  let src = "";
  if (known && Date.now() - known.at < FICHE_TTL) {
    html = known.html;
    src = known.src;
  } else {
    const fiche = await grab(
      ficheUrl,
      {
        headers: {
          accept: "text/html,application/xhtml+xml",
          "accept-language": "fr-FR,fr;q=0.9",
          "user-agent": UA,
          referer: `${base}/`,
        },
      },
      urlId,
      "fiche",
    );
    if (fiche.state !== "ok") return failed(fiche.state, urlId, "La fiche du film n'a pas répondu", started);
    html = fiche.body;
    src = extractEmbed(html);
    if (!src) return failed("expired", urlId, "Aucun lecteur sur la fiche", started);
    ficheCache.set(urlId, { at: Date.now(), html, src });
  }

  // Le contrôle anti-mauvais-film passe avant toute publication d'URL.
  const problem = validate(html, film, zag);
  if (problem) return failed("mismatch", urlId, problem, started);

  const direct = embedOf(src);
  const followed = await followEmbed(src, urlId);
  const fromRedirect = embedOf(followed.finalUrl);

  if (followed.status === 403 || followed.status === 503) {
    return failed("blocked", urlId, "Le moteur refuse la lecture", started);
  }
  if (followed.status === 404 || followed.status === 410) {
    return failed("expired", urlId, "Le flux a expiré", started);
  }

  const hash = direct?.hash ?? fromRedirect?.hash ?? "";
  if (!hash) return failed("unreachable", urlId, "Redirection du lecteur illisible", started);

  const working = await pickWorkingHost(hash, fromRedirect?.host ?? direct?.host ?? EMBED_HOSTS[0], urlId);
  if (!working) return failed("unreachable", urlId, "Aucun domaine du moteur ne répond", started, hash);

  if (!working.url.startsWith("https://")) {
    return failed("mismatch", urlId, "URL de lecture non sécurisée", started, hash, working.host);
  }

  // La playlist HLS de la page du moteur : c'est elle qui permet de jouer dans
  // notre lecteur (donc de reprendre où le spectateur s'était arrêté). Selon
  // l'hébergeur du fichier, elle accepte notre origine ou pas — quand elle ne
  // l'accepte pas, le lecteur la fait passer par notre relais.
  const stream = extractStream(working.html);
  const cors = stream ? await allowsCors(stream) : false;

  // Une lecture réussie arme la revalidation périodique (hash volatil).
  startRevalidation();
  stats.state = "ok";
  stats.lastState = "ok";
  stats.lastAt = Date.now();
  stats.ok += 1;
  stats.latencies = [...stats.latencies.slice(-9), Date.now() - started];
  trace({ url_id: urlId, step: "resolve", ms: Date.now() - started, state: "ok", host: working.host });

  return {
    embed_url: working.url,
    stream_url: stream,
    stream_cors: cors,
    // Le fichier de certains hébergeurs n'accepte que le référent de la page
    // d'intégration ; un navigateur ne peut pas le forger, le relais si.
    embed_origin: (() => {
      try {
        return new URL(src, CONFIG.origin).origin;
      } catch {
        return `https://${working.host}`;
      }
    })(),
    hash,
    host: working.host,
    status: "ok",
    url_id: urlId,
    detail: "",
    at: Date.now(),
  };
}

/**
 * Résout la lecture d'un film. `force` ignore le cache (bouton « relancer », ou
 * re-résolution après un hash expiré).
 */
export async function resolveFilm(film: PlaybackFilm, options: { force?: boolean } = {}): Promise<Resolution> {
  const started = Date.now();
  let zag: ZagFilm | null = null;
  try {
    zag = await findFilm(film);
  } catch {
    zag = null;
  }
  if (!zag) return failed("mismatch", "", "Titre absent de la base Zagziv", started);

  const cached = cache.get(zag.url_id);
  if (!options.force && cached && Date.now() - cached.at < HASH_TTL && cached.result.status === "ok") {
    return cached.result;
  }

  // Le provider ne jette jamais : une erreur inattendue devient un état.
  let result: Resolution;
  try {
    result = await resolveOnline(film, zag, started);
  } catch {
    result = failed("unreachable", zag.url_id, "Erreur inattendue du provider", started);
  }
  if (result.status === "ok") cache.set(zag.url_id, { at: Date.now(), result });
  else cache.delete(zag.url_id);
  return result;
}

/** État courant : dernier état, latences, compteurs, taille de l'index. */
export function health(): ProviderHealth {
  // Réchauffe l'index pour que la taille soit connue, sans bloquer l'appel.
  void loadIndex().catch(() => {});
  return { ...stats };
}

/* ---------------------------------------------------------- revalidation -- */

let timer: ReturnType<typeof setInterval> | null = null;

/** Repasse les hashes « ok » ; un 404/410 → expired, un 403/503 → blocked. */
async function revalidateOnce() {
  if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
  const entries = [...cache.entries()].filter(([, entry]) => entry.result.status === "ok").slice(0, 8);
  for (const [urlId, entry] of entries) {
    try {
      const res = await timedFetch(entry.result.embed_url, {
        redirect: "follow",
        headers: { accept: "text/html" },
        cache: "no-store",
      });
      const state: ProviderState | "ok" =
        res.status === 404 || res.status === 410 ? "expired" : res.status === 403 || res.status === 503 ? "blocked" : "ok";
      trace({ url_id: urlId, step: "revalidate", status: res.status, host: entry.result.host, ms: 0, state });
      if (state !== "ok") cache.set(urlId, { at: Date.now(), result: { ...entry.result, status: state } });
    } catch {
      /* réseau : on garde l'entrée telle quelle */
    }
  }
  stats.state = [...cache.values()].every((entry) => entry.result.status === "ok") ? "ok" : "degraded";
}

export function startRevalidation(intervalMs = 10 * 60 * 1000) {
  if (timer || typeof window === "undefined") return;
  timer = setInterval(() => {
    void revalidateOnce();
  }, intervalMs);
}

export function stopRevalidation() {
  if (!timer) return;
  clearInterval(timer);
  timer = null;
}
