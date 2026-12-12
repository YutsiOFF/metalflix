/**
 * LooStream : addon Stremio auto-hébergé, servi par notre propre backend.
 *
 * Le site résout les sources par `/api/resolve` puis lit le flux par
 * `/api/stream` dans son propre lecteur. Le backend peut être de trois sortes :
 *  1. la même origine (proxy Vite en dev, nginx en production) ;
 *  2. `VITE_LOOSTREAM_ORIGIN` (domaine public du service) ;
 *  3. la machine de l'utilisateur, quand la page est sur `github.io` : le
 *     service tourne alors sur 127.0.0.1:7000 et on le trouve tout seul.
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

let probing: Promise<string> | null = null;

/**
 * Origine du service. Sur une page distante (github.io), on interroge le poste
 * de l'utilisateur : si le service y tourne, tout marche sans domaine public.
 */
function resolveBase(): Promise<string> {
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
