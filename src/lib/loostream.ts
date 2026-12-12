/**
 * LooStream : addon Stremio auto-hébergé, servi par notre propre backend.
 *
 * Le site résout les sources par `/api/resolve` puis lit le flux par
 * `/api/stream` dans son propre lecteur. Le backend peut être de quatre sortes,
 * essayées dans cet ordre :
 *  1. l'adresse choisie par le visiteur (`?ls=https://…` puis mémoire locale) :
 *     c'est le seul chemin possible depuis un téléphone, où `127.0.0.1` est le
 *     téléphone lui-même et non la machine qui fait tourner le service ;
 *  2. `VITE_LOOSTREAM_ORIGIN` (adresse gravée dans le build) ;
 *  3. la même origine (proxy Vite en dev, nginx en production) ;
 *  4. la machine de l'utilisateur, quand la page y est servie : le service
 *     tourne alors sur 127.0.0.1:7000 et on le trouve tout seul.
 */

const ENV = (import.meta.env ?? {}) as Record<string, string | undefined>;

/** `VITE_LOOSTREAM=0` retire le serveur du sélecteur. */
export const LOOSTREAM_ENABLED = (ENV.VITE_LOOSTREAM ?? "1") !== "0";

const ENV_ORIGIN = (ENV.VITE_LOOSTREAM_ORIGIN ?? "").replace(/\/+$/, "");

/** La page est-elle servie par cette machine ? */
const LOCAL_PAGE =
  typeof location === "undefined" ||
  /^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(location.hostname);

/** Ports locaux du service, essayés dans cet ordre. */
const LOOPBACK = ["http://127.0.0.1:7000", "http://localhost:7000"];

/** Adresse retenue par le visiteur, gardée d'une visite à l'autre. */
const ORIGIN_KEY = "metalflix:loostream-origin";

let probing: Promise<string> | null = null;

/**
 * Normalise une adresse écrite à la main : schéma ajouté s'il manque, chemin et
 * barre finale retirés. Une valeur inutilisable rend une chaîne vide.
 */
export function cleanOrigin(value: string): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  try {
    const url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    return url.origin;
  } catch {
    return "";
  }
}

function readSearchOrigin(): string {
  try {
    const param = new URLSearchParams(location.search).get("ls");
    if (param === null) return "";
    const cleaned = cleanOrigin(param);
    if (cleaned) saveOrigin(cleaned);
    return cleaned;
  } catch {
    return "";
  }
}

/** Adresse du service choisie par le visiteur (chaîne vide si aucune). */
export function readOrigin(): string {
  const fromUrl = readSearchOrigin();
  if (fromUrl) return fromUrl;
  try {
    return cleanOrigin(localStorage.getItem(ORIGIN_KEY) ?? "");
  } catch {
    return "";
  }
}

/** Retient une adresse pour les visites suivantes de ce navigateur. */
export function saveOrigin(value: string): void {
  probing = null;
  const cleaned = cleanOrigin(value);
  if (!cleaned) return forgetOrigin();
  try {
    localStorage.setItem(ORIGIN_KEY, cleaned);
  } catch {
    /* Navigation privée : l'adresse ne survit pas, la lecture reste correcte. */
  }
}

/** Oublie l'adresse retenue : retour à la détection automatique. */
export function forgetOrigin(): void {
  probing = null;
  try {
    localStorage.removeItem(ORIGIN_KEY);
  } catch {
    /* Rien à oublier. */
  }
}

/** Le service répond-il à cette adresse ? Contrôle fait avant d'enregistrer. */
export async function checkOrigin(value: string): Promise<boolean> {
  const origin = cleanOrigin(value);
  if (!origin) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const response = await fetch(`${origin}/health`, {
      signal: controller.signal,
      mode: "cors",
      cache: "no-store",
    });
    clearTimeout(timer);
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Origine du service. Sur une page distante (github.io), on interroge le poste
 * de l'utilisateur : si le service y tourne, tout marche sans domaine public.
 */
function resolveBase(): Promise<string> {
  const chosen = readOrigin();
  if (chosen) return Promise.resolve(chosen);
  if (ENV_ORIGIN) return Promise.resolve(ENV_ORIGIN);
  // Page servie par cette machine : même origine, aucune détection.
  if (LOCAL_PAGE) return Promise.resolve("");
  probing ??= probeLoopback();
  return probing;
}

async function probeLoopback(): Promise<string> {
  for (const candidate of LOOPBACK) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      const response = await fetch(`${candidate}/health`, {
        signal: controller.signal,
        mode: "cors",
        cache: "no-store",
      });
      clearTimeout(timer);
      if (response.ok) return candidate;
    } catch {
      // Service absent à cette adresse : on essaie la suivante.
    }
  }
  return "";
}

export interface LoostreamFilm {
  id: number | string;
  type: "movie" | "series";
  title?: string;
}

/**
 * Identifiant passé à l'addon : un id IMDb (`tt…`) est envoyé tel quel, un id
 * TMDB reçoit le préfixe Stremio `tmdb:`. Une série ajoute `:saison:épisode`.
 */
export function loostreamId(film: LoostreamFilm, season?: number, episode?: number): string {
  const raw = String(film.id);
  const base = /^tt\d+$/i.test(raw) ? raw : raw.startsWith("tmdb:") ? raw : `tmdb:${raw}`;
  if (film.type !== "series" || !season || !episode) return base;
  return `${base}:${season}:${episode}`;
}

/** Une source renvoyée par /api/resolve, déjà numérotée. */
export interface LoostreamSource {
  label: string;
  number: number;
  server: string;
  lang: string;
  quality: string;
  /** URL du relais, absolue dès que le service n'est pas sur la même origine. */
  stream: string;
  kind: "hls" | "file";
}

/**
 * Liste des sources du titre (MetalFlix-3 … MetalFlix-12). Elle sert à afficher
 * les entrées dans le sélecteur « Serveur », comme les autres serveurs.
 */
export async function fetchSources(film: LoostreamFilm): Promise<LoostreamSource[]> {
  const base = await resolveBase();
  // Page distante sans service joignable : inutile d'interroger le site lui-même.
  if (!base && !LOCAL_PAGE) return [];
  const response = await fetch(
    `${base}/api/resolve/${film.type}/${encodeURIComponent(loostreamId(film))}`,
    { headers: { accept: "application/json" } },
  );
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`resolve ${response.status}`);
  const payload = (await response.json()) as { sources?: LoostreamSource[] };
  const list = Array.isArray(payload.sources) ? payload.sources : [];
  // Les chemins de relais doivent être absolus hors même origine.
  return list.map((source) => ({ ...source, stream: `${base}${source.stream}` }));
}

/** URL de l'iframe : notre page lecteur autonome, source voulue en option. */
export function playerUrl(
  film: LoostreamFilm,
  season?: number,
  episode?: number,
  source?: string,
): string {
  const id = loostreamId(film, season, episode);
  const params = new URLSearchParams();
  if (film.title) params.set("title", film.title);
  if (source) params.set("src", source);
  const query = params.toString();
  return `${ENV_ORIGIN}/player/${film.type}/${encodeURIComponent(id)}${query ? `?${query}` : ""}`;
}

/** Seul message envoyé du parent vers l'iframe (changement d'épisode). */
export function seasonMessage(season: number, episode: number): { type: "load"; season: number; episode: number } {
  return { type: "load", season, episode };
}
