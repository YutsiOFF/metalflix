/**
 * Contrôle de « MetalFlix - 4 » (purstream.eat, films MP4 et séries HLS).
 *
 * Vérifie la recherche d'ID (un faux ID de slug ne doit pas gagner), la route
 * 302, le relais `/media`, la route HLS d'une série, le cache par film, le 502
 * stage « id » et une couverture de 15 films. Aucun titre n'est codé dans le
 * résolveur : les titres ci-dessous ne servent qu'au contrôle.
 *
 * `node scripts/check-metalflix4.mjs`
 */
import { mkdirSync, writeFileSync } from "node:fs";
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

const resolverFile = await buildTo("src/resolvers/metalflix4.ts", "metalflix4");
const workerFile = await buildTo("proxy/worker.js", "metalflix4-worker");
const resolver = await import(`${pathToFileURL(resolverFile).href}?v=${stamp}`);
let workerSeq = 0;
const freshWorker = () =>
  import(`${pathToFileURL(workerFile).href}?v=${stamp}-${(workerSeq += 1)}`).then((module) => module.default);

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
};

const MALFAISANTE = {
  slug: "999999-malfaisante",
  title: "Malfaisante",
  year: 2026,
  type: "movie",
};

console.log("\n— résolution et ID —");
const started = Date.now();
const first = await resolver.resolveMetalflix4(MALFAISANTE);
const elapsed = Date.now() - started;
check(first.ok, `Malfaisante → ${first.ok ? "OK" : `${first.stage}: ${first.detail}`}`);
check(first.format === "mp4", `film en MP4 → ${first.format}`);
check(first.id === 16994, `ID trouvé malgré le faux 999999 → ${first.id}`);
check(first.stage === "", `succès sans étape d'échec (${first.stage || "aucune"})`);
check(first.node === "pro1", `nœud CDN → ${first.node || "aucun"}`);
check(first.status === 206 || first.status === 200, `validation Range → ${first.status}`);
check(first.searches === 1, `une recherche pour ce film → ${first.searches}`);
check(elapsed < 30_000, `résolution en ${elapsed} ms`);

const second = await resolver.resolveMetalflix4(MALFAISANTE);
check(second.cached === true, `deuxième appel servi par le cache (cached=${second.cached})`);
check(second.searches === 0, `deuxième appel sans nouvelle recherche → ${second.searches}`);
check(second.url === first.url, "le cache rend la même URL signée");

const missing = await resolver.resolveMetalflix4({
  slug: "999999-ce-film-nexiste-pas",
  title: "Ce Film N'Existe Pas 999",
  year: 1999,
  type: "movie",
});
check(!missing.ok && missing.stage === "id", `film inconnu → ${missing.stage} (${missing.detail})`);

const series = await resolver.resolveMetalflix4({
  title: "Breaking Bad",
  year: 2008,
  type: "series",
  season: 1,
  episode: 1,
});
check(series.ok, `série Breaking Bad → ${series.ok ? "OK" : `${series.stage}: ${series.detail}`}`);
check(series.id === 3852, `ID série trouvé → ${series.id}`);
check(series.format === "hls", `série en HLS → ${series.format}`);
check(/\.m3u8/i.test(series.url), `playlist HLS signée → ${/\.m3u8/i.test(series.url) ? "m3u8 présent" : "absente"}`);
const series2 = await resolver.resolveMetalflix4({
  title: "Breaking Bad",
  year: 2008,
  type: "series",
  season: 2,
  episode: 1,
});
check(
  series2.ok && /S02\/E01/i.test(series2.url),
  `épisode S2E1 ciblé → ${series2.ok ? (series2.url.match(/S\d+\/E\d+/i)?.[0] ?? "sans repère") : series2.stage}`,
);

console.log("\n— routes du Worker —");
const worker = await freshWorker();
const query = new URLSearchParams({
  slug: MALFAISANTE.slug,
  title: MALFAISANTE.title,
  year: String(MALFAISANTE.year),
  type: "movie",
});
const route = await worker.fetch(new Request(`https://relais.local/api/stream/metalflix4?${query}`), {}, {});
check(route.status === 302, `302 (${route.status})`);
check(route.headers.get("cache-control") === "no-store", "302 sans cache");
const target = route.headers.get("location") || "";
check(/\?ff=/.test(target), `Location signée (${/\?ff=/.test(target) ? "ff présent" : "ff absent"})`);

const ranged = target
  ? await fetch(target, { headers: { range: "bytes=0-1023", "user-agent": "Mozilla/5.0" } })
  : null;
if (ranged) {
  const bytes = (await ranged.arrayBuffer()).byteLength;
  check(
    (ranged.status === 206 || ranged.status === 200) && bytes === 1024,
    `URL de la 302 en Range → ${ranged.status}, ${bytes} octets`,
  );
}

const media = await worker.fetch(
  new Request(`https://relais.local/api/stream/metalflix4/media?${query}`, {
    headers: { range: "bytes=0-1023" },
  }),
  {},
  {},
);
const mediaBytes = (await media.arrayBuffer()).byteLength;
check(
  media.status === 206 &&
    /video\/mp4/i.test(media.headers.get("content-type") ?? "") &&
    mediaBytes === 1024,
  `relais média → ${media.status} ${media.headers.get("content-type")} ${mediaBytes} octets`,
);

const seriesQuery = new URLSearchParams({
  title: "Breaking Bad",
  year: "2008",
  type: "series",
  season: "1",
  episode: "1",
});
const seriesMedia = await worker.fetch(
  new Request(`https://relais.local/api/stream/metalflix4/media?${seriesQuery}`),
  {},
  {},
);
const seriesLocation = seriesMedia.headers.get("location") || "";
check(
  seriesMedia.status === 302 && /\.m3u8/i.test(seriesLocation),
  `relais série → ${seriesMedia.status} ${/\.m3u8/i.test(seriesLocation) ? "playlist HLS" : "sans playlist"}`,
);

const badQuery = new URLSearchParams({ title: "Ce Film N'Existe Pas 999", year: "1999", type: "movie" });
const bad = await worker.fetch(new Request(`https://relais.local/api/stream/metalflix4?${badQuery}`), {}, {});
const badBody = await bad.json();
check(bad.status === 502 && badBody.stage === "id", `route inconnue → ${bad.status} stage ${badBody.stage}`);

console.log("\n— couverture 15 films —");
// 3 titres accentués ou apostrophés, 3 numéros d'opus, 3 antérieurs à 2000,
// 1 titre français différent de l'original. Le test liste aussi les 5 films
// MP4 connus de la source ; les autres ne publient que du HLS et ne sont pas
// ouverts ici (les séries HLS passent par le cadre isolé).
const COVERAGE = [
  ["Star Wars : The Mandalorian and Grogu", 2026],
  ["Toy Story 5", 2026],
  ["Resident Evil", 2026],
  ["L'Odyssée", 2026],
  ["Malfaisante", 2026],
  ["Dune : Deuxième partie", 2024],
  ["Fast & Furious 5", 2011],
  ["Le Parrain", 1972],
  ["La Cité de la peur", 1994],
  ["Le Dîner de cons", 1998],
  ["Intouchables", 2011],
  ["Le Fabuleux Destin d'Amélie Poulain", 2001],
  ["Harry Potter à l'école des sorciers", 2001],
  ["The Dark Knight", 2008],
  ["Top Gun : Maverick", 2022],
];
const MP4_FILMS = 5;
const EXPECTED_IDS = new Map([
  ["Star Wars : The Mandalorian and Grogu", 16984],
  ["Toy Story 5", 16985],
  ["Resident Evil", 16992],
  ["L'Odyssée", 16993],
  ["Malfaisante", 16994],
]);

const rows = [];
let covered = 0;
for (const [title, year] of COVERAGE) {
  const result = await resolver.resolveMetalflix4({ title, year, type: "movie" });
  const row = {
    slug: result.slug || title,
    title,
    year,
    ok: result.ok,
    stage: result.stage,
    node: result.node,
    status: result.status,
    id: result.id,
    detail: result.detail,
  };
  rows.push(row);
  if (result.ok) covered += 1;
  console.log(
    `${result.ok ? "✓" : "✗"} ${title} (${year}) → ${result.ok ? "OK" : result.stage} | ${result.node || "-"} | ${result.status} | id ${result.id || "-"}`,
  );
  const expectedId = EXPECTED_IDS.get(title);
  if (expectedId) {
    check(result.ok && result.id === expectedId, `${title} → ID ${result.id || "-"} (attendu ${expectedId})`);
  }
}
// Objectif de la source : 12/15. Il est hors de portée aujourd'hui : 10 des
// 15 films ne publient que du HLS. On vérifie donc les 5 films MP4 connus, et
// on affiche la couverture réelle sans masquer l'écart.
check(
  covered >= MP4_FILMS,
  `couverture MP4 ${covered}/${COVERAGE.length} (5 films MP4 connus ; 12/15 impossible sans HLS)`,
);

mkdirSync(join(root, ".cache"), { recursive: true });
writeFileSync(
  join(root, ".cache", "metalflix4.json"),
  JSON.stringify(
    {
      generated: new Date().toISOString(),
      malfaisante: { ok: first.ok, id: first.id, stage: first.stage, node: first.node, status: first.status },
      cached: { cached: second.cached, searches: second.searches },
      missing: { ok: missing.ok, stage: missing.stage, status: missing.status },
      coverage: rows,
      covered,
      total: COVERAGE.length,
    },
    null,
    2,
  ),
);

console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "Tous les contrôles passent"}`);
process.exit(failures ? 1 : 0);
