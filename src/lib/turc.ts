/**
 * Films et séries turcs, lus en direct sur Wikidata (sans clé, CORS ouvert) :
 * tout ce qui a un identifiant TMDB et dont la seule langue originale est le
 * turc (le pays d'origine ramenait trop de co-productions : Taken 2, Aftersun…). Classés par notoriété (nombre d'articles
 * Wikipédia), gardés quelques jours en localStorage comme les studios.
 *
 * La liste TMDB du build (src/data/turc.json, scripts/turc.mjs) passe avant :
 * celle-ci comble ce que le build n'a pas encore vu.
 */
import { titleKey } from "./studios";

const SPARQL = "https://query.wikidata.org/sparql";
const CACHE_KEY = "metalflix:turc:v1";
const CACHE_DAYS = 3;

const QUERY = `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wikibase: <http://wikiba.se/ontology#>
SELECT ?m ?t (MAX(?l) AS ?links) WHERE {
  ?i wdt:P364 wd:Q256 .
  FILTER NOT EXISTS { ?i wdt:P364 ?other . FILTER(?other != wd:Q256) }
  { ?i wdt:P4947 ?m } UNION { ?i wdt:P4983 ?t }
  OPTIONAL { ?i wikibase:sitelinks ?l }
} GROUP BY ?m ?t`;

async function fetchTurc(): Promise<string[]> {
  const res = await fetch(`${SPARQL}?format=json&query=${encodeURIComponent(QUERY)}`, {
    headers: { accept: "application/sparql-results+json" },
  });
  if (!res.ok) throw new Error(`SPARQL ${res.status}`);
  const data = (await res.json()) as {
    results: { bindings: { m?: { value: string }; t?: { value: string }; links?: { value: string } }[] };
  };
  const best = new Map<string, number>();
  for (const row of data.results.bindings) {
    const key = row.m?.value ? `m:${row.m.value}` : row.t?.value ? `t:${row.t.value}` : "";
    if (!key) continue;
    const links = Number(row.links?.value) || 0;
    if ((best.get(key) ?? -1) < links) best.set(key, links);
  }
  return [...best.entries()].sort((a, b) => b[1] - a[1]).map(([key]) => key);
}

let pending: Promise<Map<string, number>> | null = null;

/** Clé titleKey → rang (0 = le plus connu). Vide si Wikidata ne répond pas. */
export function loadTurc(): Promise<Map<string, number>> {
  if (pending) return pending;
  pending = (async () => {
    let keys: string[] | null = null;
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) {
        const cached = JSON.parse(raw) as { at: number; keys: string[] };
        if (Date.now() - cached.at < CACHE_DAYS * 86_400_000 && Array.isArray(cached.keys)) keys = cached.keys;
      }
    } catch {
      // Cache illisible : on redemande.
    }
    if (!keys) {
      keys = await fetchTurc().catch(() => [] as string[]);
      if (keys.length) {
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({ at: Date.now(), keys }));
        } catch {
          // Mode privé : la liste vit le temps de la visite.
        }
      }
    }
    return new Map(keys.map((key, rank) => [key, rank]));
  })();
  return pending;
}

/** Rang turc d'un titre : la liste du build d'abord, puis Wikidata. */
export function turcRank(
  item: { id: number; type: "movie" | "series"; turc?: number },
  live: Map<string, number> | null,
): number | undefined {
  if (item.turc !== undefined) return item.turc;
  const rank = live?.get(titleKey(item));
  return rank === undefined ? undefined : 100_000 + rank;
}
