/**
 * Construit l'index des films Zagziv (source du serveur « MetalFlix-2 »).
 *
 * Le catalogue de Zagziv ne se cherche pas : `api_films.php` ne rend que des
 * pages de 30 films, sans paramètre de recherche, et le seul identifiant qui
 * produit un flux est le `url_id` (le dernier segment de `link`). On parcourt
 * donc tout le catalogue une fois, puis on le rapproche de notre catalogue pour
 * écrire `src/data/zagziv.json` :
 *
 *   { generated, films: [[url_id, titre, année, affiche]], ids: { tmdbId: url_id } }
 *
 * Le rapprochement est fait ici, une fois, avec tout ce que nous savons (titre
 * français, titre original, année) : le lecteur n'a plus qu'à lire l'identifiant
 * TMDB. C'est ce qui permet de retrouver les films dont les deux sources
 * n'écrivent pas le titre de la même façon, sans jamais deviner au hasard.
 *
 * `node scripts/build-zagziv.mjs` — 5 requêtes max en parallèle, 500 ms entre
 * chaque lot, comme le provider côté navigateur.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ORIGIN = "https://zagziv.com";
const TENANT = "65b2ee4";
const SITE_KEY = "zagziv";
const PAGE = 30;
const PARALLEL = 5;
const GAP = 500;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

const here = dirname(fileURLToPath(import.meta.url));
const out = resolve(here, "../src/data/zagziv.json");

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

const URL_ID = /\/b\/[^/]+\/([A-Za-z0-9]+)\/?$/;

/** « Comment braquer une banque (2026) » → titre + année. */
function splitTitle(raw) {
  const value = String(raw ?? "").trim();
  const match = /^(.*?)\s*\((\d{4})\)\s*$/.exec(value);
  return match ? { title: match[1].trim(), year: Number(match[2]) } : { title: value, year: null };
}

/** Le nom de fichier TMDB, seule partie de l'affiche comparable entre les deux sources. */
function posterHash(raw) {
  const match = /\/([A-Za-z0-9]+)\.(?:jpg|jpeg|png|webp)$/i.exec(String(raw ?? "").trim());
  return match ? match[1] : "";
}

/* ------------------------------------------------------------- clés de titre -- */

const ROMAN = { viii: "8", vii: "7", iii: "3", vi: "6", iv: "4", ix: "9", ii: "2", v: "5", x: "10" };

/**
 * « Bad Boys II » = « Bad Boys 2 », mais « Retour vers le futur II » reste
 * différent de « … III » : les numéros de suite sont traduits en chiffres avant
 * toute comparaison, sinon un simple « I » de plus suffisait à confondre deux
 * films d'une même saga.
 */
const numeral = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, "et")
    .replace(/\b1(?:ere|re)\b/g, "1")
    .replace(/\b(\d)(?:eme|e)\b/g, "$1")
    .replace(/\b(viii|vii|iii|vi|iv|ix|ii|v|x)\b/g, (word) => ROMAN[word])
    .replace(/[^a-z0-9]/g, "");

const norm = numeral;

const ARTICLES = /^(the|a|an|le|la|les|un|une|des|du|de|el|los|las|il|lo|der|die|das|een|het)/;

/** Même titre sans son article initial : « The Batman » = « Batman ». */
const loose = (value) => norm(value).replace(ARTICLES, "");

/** Sørensen–Dice sur les bigrammes : tolère une faute, un mot en trop. */
function dice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map();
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

/* ------------------------------------------------------------ leurs films -- */

async function page(offset) {
  const url = `${ORIGIN}/${TENANT}/api_films.php?offset=${offset}&limit=${PAGE}&folder=${TENANT}&pr=${SITE_KEY}`;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const res = await fetch(url, {
        headers: { "user-agent": UA, "accept-language": "fr-FR,fr;q=0.9", accept: "application/json" },
      });
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()).films ?? [];
    } catch (error) {
      if (attempt === 2) throw error;
      await sleep([1000, 4000][attempt]);
    }
  }
  return [];
}

const rows = [];
const seenUrl = new Set();
let offset = 0;
let empty = 0;

while (empty < 1) {
  const batch = [];
  for (let i = 0; i < PARALLEL; i += 1) batch.push(page(offset + i * PAGE));
  const pages = await Promise.all(batch);

  let stopped = false;
  for (const films of pages) {
    if (!films.length) {
      empty += 1;
      stopped = true;
      continue;
    }
    for (const film of films) {
      const urlId = URL_ID.exec(String(film.link ?? ""))?.[1] ?? "";
      if (!urlId || seenUrl.has(urlId)) continue;
      seenUrl.add(urlId);
      const { title, year } = splitTitle(film.title);
      if (!title) continue;
      rows.push({ urlId, title, year, poster: posterHash(film.poster) });
    }
  }
  offset += PARALLEL * PAGE;
  process.stdout.write(`\r${rows.length} films (offset ${offset})   `);
  if (stopped) break;
  await sleep(GAP);
}

// Une seule entrée par film réel : le catalogue répète parfois un titre.
const byKey = new Map();
for (const row of rows) {
  const key = `${norm(row.title)}|${row.year ?? ""}`;
  if (!byKey.has(key)) byKey.set(key, row);
}
const theirs = [...byKey.values()].sort((a, b) => a.title.localeCompare(b.title, "fr"));

/* --------------------------------------------------------- nos films -- */

const catalog = JSON.parse(readFileSync(resolve(here, "../src/data/catalog.json"), "utf8"));

const exact = new Map(); // norm(titre)|année → film
const byTitle = new Map(); // norm(titre) → films
const byLoose = new Map(); // titre sans article → films
const byYear = new Map(); // année → films

for (const row of theirs) {
  exact.set(`${norm(row.title)}|${row.year ?? ""}`, row);
  const title = norm(row.title);
  byTitle.set(title, [...(byTitle.get(title) ?? []), row]);
  const looseKey = loose(row.title);
  if (looseKey) byLoose.set(looseKey, [...(byLoose.get(looseKey) ?? []), row]);
  if (row.year) byYear.set(row.year, [...(byYear.get(row.year) ?? []), row]);
}

const near = (row, year) => !year || !row.year || Math.abs(row.year - year) <= 1;

/**
 * Rapprochement en cascade : du plus sûr au plus souple. Une année qui ne
 * colle pas disqualifie la correspondance, un titre ambigu ne devine jamais.
 */
function match(film) {
  const year = film.year;
  const names = [film.title, film.alt].filter(Boolean);
  const keys = [...new Set(names.map(norm))];
  const looseKeys = [...new Set(names.map(loose))].filter(Boolean);

  for (const key of keys) {
    const hit = exact.get(`${key}|${year}`);
    if (hit) return [hit, "titre + année"];
  }

  for (const key of keys) {
    const pool = (byTitle.get(key) ?? []).filter((row) => near(row, year));
    if (pool.length === 1) return [pool[0], "titre"];
  }

  for (const key of looseKeys) {
    const pool = (byLoose.get(key) ?? []).filter((row) => near(row, year));
    if (pool.length === 1) return [pool[0], "titre sans article"];
  }

  // Faute de frappe, mot ajouté (« : le film », « - Partie 2 »), titre traduit
  // à moitié : on ne retient qu'un gagnant net, à année égale.
  // Une suite ne se confond jamais avec un autre tome : si les deux titres
  // finissent par un numéro différent, la comparaison s'arrête là.
  const tail = (value) => /(\d+)$/.exec(value)?.[1] ?? "";
  const safe = (key, row) => {
    const ours = tail(key);
    const theirs = tail(norm(row.title));
    if (ours && theirs && ours !== theirs) return 0;
    if (Boolean(ours) !== Boolean(theirs)) return 0;
    return Math.max(dice(key, norm(row.title)), dice(key, loose(row.title)));
  };

  let best = null;
  let bestScore = 0;
  let tie = false;
  for (const key of keys) {
    for (const row of byYear.get(year) ?? []) {
      const score = safe(key, row);
      if (score > bestScore + 0.0001) {
        best = row;
        bestScore = score;
        tie = false;
      } else if (Math.abs(score - bestScore) < 0.0001) {
        tie = true;
      }
    }
  }
  if (best && !tie && bestScore >= 0.9) return [best, "similaire"];

  return [null, ""];
}

const ids = {};
const stats = new Map();
const used = new Map();
let films = 0;

for (const row of catalog) {
  const [tmdbId, title, year, code, poster, , , alt] = row;
  if (code !== 0 || !poster || !title || !year) continue;
  films += 1;
  const [hit, how] = match({ title, year, alt });
  if (!hit) continue;
  ids[tmdbId] = hit.urlId;
  stats.set(how, (stats.get(how) ?? 0) + 1);
  used.set(hit.urlId, (used.get(hit.urlId) ?? 0) + 1);
}

const matched = Object.keys(ids).length;
const shared = [...used.values()].filter((count) => count > 1).length;

writeFileSync(
  out,
  `${JSON.stringify({
    generated: new Date().toISOString(),
    films: theirs.map((row) => [row.urlId, row.title, row.year, row.poster]),
    ids,
  })}\n`,
  "utf8",
);

console.log(`\n${theirs.length} films Zagziv, ${matched}/${films} films du catalogue rapprochés`);
for (const [how, count] of [...stats.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${how.padEnd(18)} ${count}`);
}
if (shared) console.log(`  ${shared} url_id partagés par plusieurs films (vérifiés par le provider)`);
console.log(`écrit dans ${out}`);
