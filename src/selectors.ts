/**
 * Sélections de l'accueil, à partir du catalogue local uniquement.
 *
 * Aucune requête TMDB n'est faite ici : les titres viennent de catalog.json /
 * catalog-rest.json, et les notes de top.json (pré-généré au build par
 * scripts/top-rated.mjs). Ce fichier ne remplace rien dans src/lib : il ne fait
 * que composer les fonctions déjà exportées par lib/catalog.
 */
import { ratedTop, seriesTop, topNote, type Title } from "./lib/catalog";

export const CURRENT_YEAR = new Date().getFullYear();
const TODAY = new Date().toISOString().slice(0, 10);

/** Déjà sorti (une date vérifiée au build passe avant l'année annoncée). */
export function isReleased(item: Title): boolean {
  if (item.pending || item.fresh) return false;
  if (item.date) return item.date <= TODAY;
  return item.year > 0 && item.year <= CURRENT_YEAR;
}

/** Sorti et avec une affiche : ce dont les rangées ont besoin. */
export function posterItems(list: Title[]): Title[] {
  return list.filter((item) => item.poster && isReleased(item));
}

export function kindLabel(item: Title): string {
  if (item.category === "anime") return "Anime";
  return item.category === "serie" ? "Série" : "Film";
}

/** Note TMDB (top.json) quand le titre en a une. */
export function noteOf(item: Title): number | null {
  return topNote(item.id);
}

/** « 94 % recommandé », la même note ramenée sur 100. */
export function matchScore(item: Title): number | null {
  const note = topNote(item.id);
  return note ? Math.round(note * 10) : null;
}

/**
 * « Tendances du moment » : les films les mieux notés du catalogue local,
 * entremêlés aux séries les plus récentes — un mélange des deux, plutôt que
 * deux familles mises bout à bout.
 */
export function trending(list: Title[], count = 24): Title[] {
  const pool = posterItems(list);
  const films = [...pool]
    .filter((item) => item.category === "film" && !item.anime)
    .sort((a, b) => (topNote(b.id) ?? 0) - (topNote(a.id) ?? 0) || b.year - a.year);
  const series = [...pool]
    .filter((item) => item.category === "serie" && !item.anime)
    .sort((a, b) => b.year - a.year || a.title.localeCompare(b.title, "fr"));

  const out: Title[] = [];
  for (let i = 0; i < count; i += 1) {
    if (films[i]) out.push(films[i]);
    if (series[i]) out.push(series[i]);
  }
  return out.slice(0, count);
}

/** Les films les mieux notés (top.json), déjà ordonnés par lib/catalog. */
export function bestMovies(list: Title[], count = 24): Title[] {
  return ratedTop(list, count);
}

/** Les séries les plus connues que le catalogue peut lire. */
export function bestSeries(list: Title[], count = 24): Title[] {
  return seriesTop(list, count);
}
