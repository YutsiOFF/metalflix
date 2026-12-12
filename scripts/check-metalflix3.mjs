/**
 * Contrôle du serveur « MetalFlix-3 » sur le vrai code livré.
 *
 * Deux parties :
 *   1. la route `GET /api/stream/metalflix3` du Worker, appelée directement
 *      (`worker.fetch`), avec un compteur de requêtes vers miaw ;
 *   2. la couverture : 15 films du catalogue, dont 3 titres à accents ou
 *      apostrophes, 2 numéros d'opus, 1 film d'avant 2000 et 1 dont le titre
 *      français diffère du titre original.
 *
 * `node scripts/check-metalflix3.mjs`
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const stamp = `${process.pid}-${Date.now()}`;

const { build } = await import("esbuild");

async function buildTo(entry, name) {
  const outfile = join(tmpdir(), `${name}-${stamp}.mjs`);
  await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile,
    logLevel: "warning",
  });
  return outfile;
}

const resolverFile = await buildTo("src/resolvers/metalflix3.ts", "metalflix3");
const workerFile = await buildTo("proxy/worker.js", "metalflix3-worker");
const resolver = await import(`${pathToFileURL(resolverFile).href}?v=${stamp}`);

// Chaque import d'un même fichier avec un suffixe différent repart d'un module
// neuf : c'est le seul moyen de tester le cache et le verrou sans les vider.
let workerSeq = 0;
const freshWorker = () =>
  import(`${pathToFileURL(workerFile).href}?v=${stamp}-${(workerSeq += 1)}`).then((module) => module.default);

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
};

/* ------------------------------------------------ compteur de requêtes miaw -- */

const realFetch = globalThis.fetch;
let miawCalls = 0;
let blockedHost = "";
globalThis.fetch = (input, init) => {
  const url = typeof input === "string" ? input : input.url ?? String(input);
  if (url.startsWith("https://miaw.tv/")) miawCalls += 1;
  if (blockedHost && url.includes(`//${blockedHost}`)) {
    return Promise.reject(new Error(`hôte bloqué pour le test : ${blockedHost}`));
  }
  return realFetch(input, init);
};

const routeWith = (worker, query) =>
  worker.fetch(new Request(`https://relais.local/api/stream/metalflix3?${new URLSearchParams(query)}`), {}, {});

const METEORS = {
  slug: "meteors-2025",
  title: "Meteors",
  originalTitle: "",
  year: "2025",
  tmdbId: "1258683",
};

/* ----------------------------------------------------------- 1. la route -- */

console.log("\n— route GET /api/stream/metalflix3 —");
const routeWorker = await freshWorker();
const route = (query) => routeWith(routeWorker, query);
miawCalls = 0;
const first = await route(METEORS);
const location = first.headers.get("location") ?? "";
const firstCalls = miawCalls;
check(first.status === 302, `meteors-2025 → 302 (${first.status})`);
check(/^https:\/\/pro\d+\..+\/(?:movies|series)\/.+\.mp4\?ff=/.test(location), "la cible est une URL MP4 signée du pool");
check(first.headers.get("cache-control") === "no-store", `Cache-Control: no-store (${first.headers.get("cache-control")})`);
check(/access-control-allow-origin/.test([...first.headers.keys()].join(",")), "la réponse porte l'en-tête CORS");

// Le relais de lecture : c'est lui que le <video> utilise (le CDN refuse le
// référent GitHub Pages, une 302 seule serait bloquée par le navigateur).
const media = await routeWorker.fetch(
  new Request(
    `https://relais.local/api/stream/metalflix3/media?${new URLSearchParams(METEORS)}`,
    { headers: { range: "bytes=0-1023" } },
  ),
  {},
  {},
);
const mediaBytes = await media.arrayBuffer();
check(
  media.status === 206 && /video\/mp4/i.test(media.headers.get("content-type") ?? "") && mediaBytes.byteLength === 1024,
  `relais média → ${media.status} ${media.headers.get("content-type")} ${mediaBytes.byteLength} octets`,
);

if (location) {
  const range = await realFetch(location, { headers: { range: "bytes=0-1023" } });
  const type = range.headers.get("content-type") ?? "";
  check(
    (range.status === 206 || range.status === 200) && /video\/mp4/i.test(type),
    `Range: bytes=0-1023 sur la cible → ${range.status} ${type}`,
  );
  await range.body?.cancel();
}

const second = await route(METEORS);
const secondLocation = second.headers.get("location") ?? "";
check(second.status === 302 && secondLocation === location, "deuxième appel dans la minute → même URL signée");
check(miawCalls === firstCalls, `deuxième appel → aucune nouvelle résolution (${miawCalls - firstCalls} requête miaw)`);

const concurrentWorker = await freshWorker();
miawCalls = 0;
const concurrent = await Promise.all([
  routeWith(concurrentWorker, METEORS),
  routeWith(concurrentWorker, METEORS),
]);
check(
  concurrent.every((res) => res.status === 302) && concurrent[0].headers.get("location") === concurrent[1].headers.get("location"),
  "deux appels simultanés → une seule résolution, même URL",
);
check(miawCalls <= 4, `résolution unique sous concurrence (${miawCalls} requêtes miaw)`);

const ghost = await route({ slug: "film-qui-nexiste-pas-9999", title: "zzzz introuvable", year: "1899" });
const ghostText = await ghost.text();
let ghostJson = {};
try {
  ghostJson = JSON.parse(ghostText);
} catch {
  /* pas du JSON */
}
check(ghost.status === 502, `slug inexistant → 502 (${ghost.status})`);
check(
  typeof ghostJson.error === "string" && Array.isArray(ghostJson.triedNodes) && typeof ghostJson.scraped === "boolean",
  `corps d'échec { error, triedNodes, scraped } (${Object.keys(ghostJson).join(", ")})`,
);

// Scraping coupé : la reconstruction du nom de fichier doit prendre le relais.
blockedHost = "miaw.tv";
const rebuilt = await routeWith(await freshWorker(), METEORS);
const rebuiltLocation = rebuilt.headers.get("location") ?? "";
check(
  rebuilt.status === 302 && Boolean(rebuiltLocation),
  `scraping coupé → reconstruction (${rebuilt.status}, ${rebuiltLocation.replace(/\?ff=.*/, "") || "aucune URL"})`,
);
blockedHost = "";

// Nœud canonique coupé : tous les hôtes réécrivent vers lui, donc le repli
// s'exécute mais ne peut rien servir. La réponse doit rester un 502 propre.
blockedHost = "pro4.logistilla.website";
const cut = await routeWith(await freshWorker(), METEORS);
const cutJson = await cut.json().catch(() => ({}));
check(
  cut.status === 502 && Array.isArray(cutJson.triedNodes) && cutJson.triedNodes.length > 1,
  `pro4 coupé → repli exécuté sur ${cutJson.triedNodes?.length ?? 0} nœuds, 502 propre (${cut.status})`,
);
blockedHost = "";

/* ------------------------------------------------ 2. couverture catalogue -- */

const rows = [
  ...JSON.parse(readFileSync(join(root, "src/data/catalog.json"), "utf8")),
  ...JSON.parse(readFileSync(join(root, "src/data/catalog-rest.json"), "utf8")),
];

const films = rows
  .filter((row) => row[3] === 0 && row[1] && row[2] >= 1900 && row[4])
  .map((row) => ({
    id: row[0],
    title: row[1],
    year: row[2],
    originalTitle: typeof row[7] === "string" ? row[7] : "",
  }));

const ACCENT = /[àâäéèêëîïôöùûüçœæÀÂÄÉÈÊËÎÏÔÖÙÛÜÇŒÆ]|['’]/;
const OPUS = /(\b(II|III|IV|V|VI|VII|VIII)\b|\b(tome|chapitre|partie|suite|vol\.?)\s*\d|:?\s*(2|3|4)$)/i;
const traits = (film) => [
  ACCENT.test(film.title) ? "accent" : "",
  OPUS.test(film.title) ? "opus" : "",
  film.year < 2000 ? "avant-2000" : "",
  film.originalTitle && film.originalTitle !== film.title ? "titre-différent" : "",
].filter(Boolean);

let seed = 20261212;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const shuffle = (list) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

const chosen = [];
const take = (list) => {
  for (const film of shuffle(list)) {
    if (!chosen.some((entry) => entry.id === film.id)) {
      chosen.push(film);
      return;
    }
  }
};
take(films.filter((film) => ACCENT.test(film.title)));
take(films.filter((film) => ACCENT.test(film.title)));
take(films.filter((film) => ACCENT.test(film.title)));
take(films.filter((film) => OPUS.test(film.title)));
take(films.filter((film) => OPUS.test(film.title)));
take(films.filter((film) => film.year < 2000));
take(films.filter((film) => film.originalTitle && film.originalTitle !== film.title));
for (const film of shuffle(films)) {
  if (chosen.length >= 15) break;
  if (!chosen.some((entry) => entry.id === film.id)) chosen.push(film);
}

console.log("\n— couverture : 15 films du catalogue —");
const table = [];
for (const film of chosen) {
  const started = Date.now();
  const result = await resolver.resolveMetalflix3({
    slug: "",
    title: film.title,
    originalTitle: film.originalTitle,
    year: film.year,
    tmdbId: film.id,
  });
  table.push({
    film: `${film.title} (${film.year})`,
    traits: traits(film).join(", ") || "—",
    slug: result.slug || "(introuvable)",
    result: result.ok ? "OK" : `ÉCHEC — ${result.detail}`,
    mode: result.mode || "—",
    node: result.node || "—",
    http: result.status,
    ms: Date.now() - started,
  });
  console.log(
    `${result.ok ? "OK  " : "FAIL"} ${film.title} (${film.year}) → ${result.slug || "?"} ` +
      `[${result.mode || "-"} ${result.node || "-"} ${result.status}] ${Date.now() - started} ms`,
  );
}

const resolved = table.filter((row) => row.result === "OK").length;
console.log("\n| # | film | traits | slug | résultat | voie | nœud | HTTP |");
console.log("| - | ---- | ------ | ---- | -------- | ---- | ---- | ---- |");
table.forEach((row, index) => {
  console.log(`| ${index + 1} | ${row.film} | ${row.traits} | ${row.slug} | ${row.result} | ${row.mode} | ${row.node} | ${row.http} |`);
});
console.log(`\n${resolved}/15 résolus`);
mkdirSync(join(root, ".cache"), { recursive: true });
writeFileSync(
  join(root, ".cache", "metalflix3-coverage.json"),
  JSON.stringify({ generated: new Date().toISOString(), resolved, table }, null, 2),
);

console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "tous les contrôles de route passent"}\n`);
process.exit(failures ? 1 : 0);
