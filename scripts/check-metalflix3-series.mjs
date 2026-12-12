/**
 * Contrôle des séries sur « MetalFlix - 3 ». MetalFlix-2 est un site de films :
 * il n'est pas proposé sur une série.
 *
 * Une fiche de série ne ressemble pas à une fiche de film : miaw publie
 * `/series/<slug>/episode/<n>/saison/<n>`, la page ne contient aucune URL de
 * fichier, seulement un jeton `blink`. Ce script vérifie la résolution réelle,
 * le Range sur le MP4 signé, le cache par épisode et la route du Worker.
 *
 * `node scripts/check-metalflix3-series.mjs`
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

const resolverFile = await buildTo("src/resolvers/metalflix3.ts", "metalflix3-series");
const workerFile = await buildTo("proxy/worker.js", "metalflix3-series-worker");
const resolver = await import(`${pathToFileURL(resolverFile).href}?v=${stamp}`);

let workerSeq = 0;
const freshWorker = () =>
  import(`${pathToFileURL(workerFile).href}?v=${stamp}-${(workerSeq += 1)}`).then((module) => module.default);

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
};

const BREAKING_BAD = {
  title: "Breaking Bad",
  year: 2008,
  tmdbId: 1396,
  type: "series",
  season: 1,
  episode: 1,
};

const STRANGER_THINGS = {
  title: "Stranger Things",
  year: 2016,
  tmdbId: 66732,
  type: "series",
  season: 1,
  episode: 1,
};

async function rangeOk(url) {
  try {
    const res = await fetch(url, {
      headers: { range: "bytes=0-1023", referer: "https://miaw.tv/", "user-agent": "Mozilla/5.0" },
    });
    const type = res.headers.get("content-type") ?? "";
    const bytes = (await res.arrayBuffer()).byteLength;
    // Le pool répond parfois sans Content-Type sur un 206 : les octets et le
    // code suffisent, comme dans `validates` du résolveur.
    return { ok: (res.status === 206 || res.status === 200) && (!type || /video\/mp4/i.test(type)) && bytes === 1024, status: res.status, type, bytes };
  } catch (error) {
    return { ok: false, status: 0, type: error instanceof Error ? error.message : String(error), bytes: 0 };
  }
}

console.log("\n— résolution d'un épisode —");
const started = Date.now();
const first = await resolver.resolveMetalflix3(BREAKING_BAD);
const elapsed = Date.now() - started;
check(first.ok, `Breaking Bad S1E1 → ${first.ok ? "OK" : first.detail}`);
check(first.scraped && first.mode === "scraping", `voie scraping (${first.mode}, scraped=${first.scraped})`);
check(/\/series\//.test(first.url), `l'URL est un fichier de série (${first.node || "sans nœud"})`);
check(first.slug === "breaking-bad", `slug trouvé par recherche : ${first.slug}`);
check(elapsed < 30_000, `résolution en ${elapsed} ms`);

const firstRange = first.url ? await rangeOk(first.url) : null;
if (firstRange) {
  check(firstRange.ok, `Range: bytes=0-1023 → ${firstRange.status} ${firstRange.type} ${firstRange.bytes} octets`);
}

const again = await resolver.resolveMetalflix3(BREAKING_BAD);
check(again.cached === true, `deuxième appel servi par le cache (cached=${again.cached})`);
check(again.url === first.url, "le cache rend la même URL signée");

const nextEpisode = await resolver.resolveMetalflix3({ ...BREAKING_BAD, episode: 2 });
check(nextEpisode.ok && nextEpisode.url !== first.url, `épisode suivant résolu séparément (${nextEpisode.ok ? "OK" : nextEpisode.detail})`);

const other = await resolver.resolveMetalflix3(STRANGER_THINGS);
check(other.ok, `Stranger Things S1E1 → ${other.ok ? "OK" : other.detail}`);

console.log("\n— route GET /api/stream/metalflix3 (type=series) —");
const worker = await freshWorker();
const query = new URLSearchParams({ ...BREAKING_BAD, year: "2008", tmdbId: "1396", season: "1", episode: "1" });
const route = await worker.fetch(new Request(`https://relais.local/api/stream/metalflix3?${query}`), {}, {});
check(route.status === 302, `302 (${route.status})`);
const media = await worker.fetch(
  new Request(`https://relais.local/api/stream/metalflix3/media?${query}`, { headers: { range: "bytes=0-1023" } }),
  {},
  {},
);
const bytes = (await media.arrayBuffer()).byteLength;
check(
  media.status === 206 && /video\/mp4/i.test(media.headers.get("content-type") ?? "") && bytes === 1024,
  `relais média → ${media.status} ${media.headers.get("content-type")} ${bytes} octets`,
);

mkdirSync(join(root, ".cache"), { recursive: true });
writeFileSync(
  join(root, ".cache", "metalflix3-series.json"),
  JSON.stringify(
    {
      generated: new Date().toISOString(),
      breakingBad: { ok: first.ok, slug: first.slug, node: first.node, mode: first.mode, url: first.ok ? "signée" : "" },
      strangerThings: { ok: other.ok, slug: other.slug, node: other.node, mode: other.mode },
      range: firstRange,
    },
    null,
    2,
  ),
);

console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "Tous les contrôles passent"}`);
process.exit(failures ? 1 : 0);
