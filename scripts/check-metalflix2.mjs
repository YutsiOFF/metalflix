/**
 * Contrôle du serveur « MetalFlix-2 » sur le vrai module livré.
 *
 * Le module est écrit en TypeScript : on le compile à la volée (esbuild, déjà
 * présent via Vite) puis on l'exécute dans Node, qui ignore le CORS comme un
 * serveur — c'est le même code que le navigateur.
 *
 * Critères vérifiés :
 *   - 30 films consécutifs résolus, 30/30 `ok`, aucun `mismatch` ;
 *   - titre de la fiche comparable au film demandé à chaque fois ;
 *   - Spider-Man n'est jamais servi sur la fiche d'Avengers, et réciproquement,
 *     y compris après plusieurs re-résolutions.
 *
 * `node scripts/check-metalflix2.mjs`
 */
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const bundle = join(tmpdir(), `metalflix2-${process.pid}.mjs`);

const { build } = await import("esbuild");
await build({
  absWorkingDir: root,
  entryPoints: ["src/lib/metalflix2.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  outfile: bundle,
  logLevel: "warning",
});

const provider = await import(pathToFileURL(bundle).href);
const catalog = JSON.parse(readFileSync(join(root, "src/data/catalog.json"), "utf8"));

const film = (row) => ({
  id: row[0],
  title: row[1],
  year: row[2],
  poster: row[4] ? `https://image.tmdb.org/t/p/w500/${row[4]}` : "",
});

const movies = catalog.filter((row) => row[3] === 0 && row[4] && row[1] && row[2]).map(film);

// Deux films que rien ne doit confondre.
const spider = movies.find((entry) => /^spider-man/i.test(entry.title) && entry.year >= 2017);
const avengers = movies.find((entry) => /^avengers\b/i.test(entry.title) && entry.year === 2012);

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
};

/* ------------------------------------------------- 30 films consécutifs -- */

console.log("\n— 30 films résolus —");
const sample = [];
for (const entry of movies) {
  if (sample.length >= 30) break;
  if (!(await provider.loadSupports(entry))) continue;
  sample.push(entry);
}

const results = [];
for (const [index, entry] of sample.entries()) {
  const started = Date.now();
  const result = await provider.resolveFilm(entry);
  results.push({ entry, result });
  const ok = result.status === "ok" && /^https:\/\/[a-z0-9.-]+\/iframe\/[A-Za-z0-9]+$/i.test(result.embed_url);
  console.log(
    `${String(index + 1).padStart(2, " ")}. ${ok ? "ok  " : result.status.padEnd(4)} ${entry.title} (${entry.year})` +
      ` → ${result.host || "—"} ${result.hash || ""} ${result.detail ? `« ${result.detail} »` : ""} [${Date.now() - started} ms]`,
  );
}

check(sample.length === 30, `30 films trouvés dans la base (${sample.length})`);
check(
  results.every(({ result }) => result.status === "ok"),
  `30/30 en « ok » (${results.filter(({ result }) => result.status === "ok").length})`,
);
check(
  results.every(({ result }) => result.status !== "mismatch"),
  `aucun « mismatch » (${results.filter(({ result }) => result.status === "mismatch").length})`,
);
const hashes = new Set(results.map(({ result }) => result.hash).filter(Boolean));
check(hashes.size === results.length, `un hash distinct par film (${hashes.size}/${results.length})`);
const withStream = results.filter(({ result }) => /^https:\/\/.+\.m3u8/i.test(result.stream_url));
check(withStream.length >= 28, `playlist HLS publiée pour ${withStream.length}/30 films`);
check(
  withStream.every(({ result }) => result.stream_url.startsWith("https://")),
  "toutes les playlists sont en https",
);

/* ------------------------------------------ tomes voisins d'une saga -- */

console.log("\n— tomes voisins —");
const sagaII = movies.find((entry) => /retour vers le futur ii$/i.test(entry.title));
const sagaIII = movies.find((entry) => /retour vers le futur iii$/i.test(entry.title));
if (sagaII && sagaIII) {
  const [two, three] = [await provider.resolveFilm(sagaII), await provider.resolveFilm(sagaIII)];
  check(two.status === "ok" && three.status === "ok", `les deux tomes se résolvent (${two.status}, ${three.status})`);
  check(two.url_id !== three.url_id, "chaque tome a son propre url_id");
  check(two.hash !== three.hash, "chaque tome a son propre hash");
} else {
  check(false, "les deux tomes sont dans le catalogue");
}

/* --------------------------------------- Spider-Man n'est pas Avengers -- */

console.log("\n— Spider-Man / Avengers —");
if (!spider || !avengers) {
  check(false, "les deux films de contrôle sont dans le catalogue");
} else {
  const runs = [];
  for (let pass = 0; pass < 2; pass += 1) {
    runs.push(await provider.resolveFilm(spider, { force: pass > 0 }));
    runs.push(await provider.resolveFilm(avengers, { force: pass > 0 }));
  }
  const [s1, a1, s2, a2] = runs;
  for (const [label, result] of [
    ["Spider-Man", s1],
    ["Avengers", a1],
    ["Spider-Man (re-résolu)", s2],
    ["Avengers (re-résolu)", a2],
  ]) {
    check(result.status === "ok", `${label} résolu (${result.host} ${result.hash})`);
  }
  check(s1.embed_url !== a1.embed_url, "les deux URL de lecture sont différentes");
  check(s1.hash !== a1.hash, "les deux hash sont différents");
  check(s1.embed_url === s2.embed_url, "Spider-Man garde le même flux après re-résolution");
  check(a1.embed_url === a2.embed_url, "Avengers garde le même flux après re-résolution");
  check(!s1.embed_url.includes(a1.hash) && !a1.embed_url.includes(s1.hash), "aucun hash ne fuit d'un film à l'autre");
}

/* ---------------------------------------- changement de nom du site -- */

console.log("\n— domaine déclaré invalide —");
{
  const altBundle = join(tmpdir(), `metalflix2-alt-${process.pid}.mjs`);
  await build({
    absWorkingDir: root,
    entryPoints: ["src/lib/metalflix2.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: altBundle,
    logLevel: "warning",
    define: { "import.meta.env": JSON.stringify({ VITE_ZAGZIV_ORIGIN: "https://zagziv.invalid" }) },
  });
  const alt = await import(`${pathToFileURL(altBundle).href}?alt=${Date.now()}`);
  const altResult = await alt.resolveFilm(sample[0], { force: true });
  check(altResult.status === "ok", `origine déclarée morte → repli automatique (${altResult.status})`);
  check(Boolean(altResult.stream_url), `playlist lue malgré l'origine changée (${Boolean(altResult.stream_url)})`);
}

/* ------------------------------------ film absent de la base Zagziv -- */

console.log("\n— film absent —");
const absent = movies.find((entry) => entry.title === "Digger" && entry.year === 2026) ?? {
  id: 1248832,
  title: "Digger",
  year: 2026,
  poster: "",
};
check(!(await provider.loadSupports(absent)), `${absent.title} n'est pas dans la base : serveur non proposé`);
const ghost = await provider.resolveFilm(absent);
check(ghost.status === "mismatch" && !ghost.embed_url, `résolution refusée proprement (${ghost.status}, ${ghost.detail})`);

/* ------------------------------------------------ état du provider -- */

console.log("\n— santé —");
const health = provider.health();
console.log(JSON.stringify(health));
check(health.ok >= 32, `résolutions réussies (${health.ok})`);
check(health.failed === 1, `un seul échec, celui du film absent (${health.failed})`);

console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "tous les contrôles passent"}\n`);
process.exit(failures ? 1 : 0);
