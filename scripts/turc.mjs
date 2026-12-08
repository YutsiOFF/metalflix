// Les films et séries turcs du catalogue, pour la catégorie « Turc ».
//
// Le catalogue ne connaît pas le pays d'origine : on demande à TMDB (discover)
// tout ce qui est en langue originale turque (pas le pays : trop de co-productions), trié par
// popularité, puis on garde ce que le catalogue lit vraiment.
//
// Sortie : src/data/turc.json = { generated, keys: ["1:12345", "0:678", …] }
// ("0:" film, "1:" série), du plus populaire au moins populaire.
// Sans réseau ou sans clé, le fichier existant est gardé tel quel.
//
// Run: node scripts/turc.mjs
import { readFile, writeFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const out = new URL("src/data/turc.json", root);

let key = "";
try {
  key = (await readFile(new URL(".cache/tmdb-key", root), "utf8")).trim();
} catch {
  // pas de clé
}
if (!key) {
  console.log("[turc] Pas de cle TMDB (.cache/tmdb-key) : liste turque inchangee.");
  process.exit(0);
}

const rows = [
  ...JSON.parse(await readFile(new URL("src/data/catalog.json", root), "utf8")),
  ...JSON.parse(await readFile(new URL("src/data/catalog-rest.json", root), "utf8")),
];
const known = new Set(rows.map((row) => `${row[3] === 0 ? 0 : 1}:${row[0]}`));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function page(kind, params, n) {
  const url = new URL(`https://api.themoviedb.org/3/discover/${kind}`);
  url.searchParams.set("api_key", key);
  url.searchParams.set("sort_by", "popularity.desc");
  url.searchParams.set("include_adult", "false");
  url.searchParams.set("page", String(n));
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const res = await fetch(url).catch(() => null);
    if (res?.ok) return res.json();
    if (res && res.status !== 429 && res.status < 500) return null;
    await sleep(800 * (attempt + 1));
  }
  return null;
}

/** Tous les résultats d'une requête discover (500 pages au plus côté TMDB). */
async function all(kind, params) {
  const found = [];
  const first = await page(kind, params, 1);
  if (!first) throw new Error("TMDB injoignable");
  const pages = Math.min(first.total_pages ?? 1, 500);
  found.push(...(first.results ?? []));
  for (let start = 2; start <= pages; start += 8) {
    const batch = [];
    for (let n = start; n < start + 8 && n <= pages; n += 1) batch.push(page(kind, params, n));
    for (const data of await Promise.all(batch)) found.push(...(data?.results ?? []));
  }
  return found;
}

// Les films turcs dépassent la limite de 500 pages : on découpe par période.
const MOVIE_SLICES = [
  ["1900-01-01", "1979-12-31"],
  ["1980-01-01", "1999-12-31"],
  ["2000-01-01", "2012-12-31"],
  ["2013-01-01", "2019-12-31"],
  ["2020-01-01", "2100-12-31"],
];

const scored = new Map();
function add(code, item) {
  const id = `${code}:${item.id}`;
  if (!known.has(id)) return;
  const popularity = Number(item.popularity) || 0;
  if ((scored.get(id) ?? -1) < popularity) scored.set(id, popularity);
}

try {
  for (const item of await all("tv", { with_original_language: "tr" })) add(1, item);
  for (const [from, to] of MOVIE_SLICES) {
    for (const item of await all("movie", {
      with_original_language: "tr",
      "primary_release_date.gte": from,
      "primary_release_date.lte": to,
    })) add(0, item);
  }
} catch (error) {
  console.log(`[turc] ${error.message} : liste turque inchangee.`);
  process.exit(0);
}

const keys = [...scored.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
if (!keys.length) {
  console.log("[turc] Aucun titre turc trouve : liste inchangee.");
  process.exit(0);
}
await writeFile(out, JSON.stringify({ generated: new Date().toISOString(), keys }));
const series = keys.filter((id) => id.startsWith("1:")).length;
console.log(`[turc] ${keys.length} titres turcs (${series} series, ${keys.length - series} films).`);
