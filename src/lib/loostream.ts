/**
 * LooStream : addon Stremio auto-hébergé, servi par notre propre backend.
 *
 * La page parente n'a rien à résoudre : elle monte /player/:type/:id dans son
 * iframe, et cette page contient le player complet et le sélecteur de sources
 * (MetalFlix-3 … MetalFlix-12). Aucun appel réseau ne part d'ici.
 */

const ENV = (import.meta.env ?? {}) as Record<string, string | undefined>;

/** `VITE_LOOSTREAM=0` retire le serveur du sélecteur. */
export const LOOSTREAM_ENABLED = (ENV.VITE_LOOSTREAM ?? "1") !== "0";

/** Origine du service ; vide = même origine que le site (recommandé). */
const BASE = (ENV.VITE_LOOSTREAM_ORIGIN ?? "").replace(/\/+$/, "");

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
  /** Chemin du relais : /api/stream/<jeton>. Lu par notre lecteur, pas d'iframe. */
  stream: string;
  kind: "hls" | "file";
}

/**
 * Liste des sources du titre (MetalFlix-3 … MetalFlix-12). Elle sert à afficher
 * les entrées dans le sélecteur « Serveur », comme les autres serveurs.
 */
export async function fetchSources(film: LoostreamFilm): Promise<LoostreamSource[]> {
  const response = await fetch(`${BASE}/api/resolve/${film.type}/${encodeURIComponent(loostreamId(film))}`, {
    headers: { accept: "application/json" },
  });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error(`resolve ${response.status}`);
  const payload = (await response.json()) as { sources?: LoostreamSource[] };
  const list = Array.isArray(payload.sources) ? payload.sources : [];
  // Le service peut vivre sur une autre origine (GitHub Pages + domaine du
  // service) : les chemins de relais doivent alors être absolus.
  return list.map((source) => ({ ...source, stream: `${BASE}${source.stream}` }));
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
  return `${BASE}/player/${film.type}/${encodeURIComponent(id)}${query ? `?${query}` : ""}`;
}

/** Seul message envoyé du parent vers l'iframe (changement d'épisode). */
export function seasonMessage(season: number, episode: number): { type: "load"; season: number; episode: number } {
  return { type: "load", season, episode };
}
