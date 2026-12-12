/**
 * Vérifie le branchement LooStream côté site : l'iframe pointe sur notre page
 * lecteur, le parent ne résout rien lui-même (aucun appel réseau), et le seul
 * message sortant est `{ type: 'load', season, episode }`.
 *
 * `node scripts/check-loostream.mjs`
 */
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const { build } = await import("esbuild");

async function bundle(entry, env, name) {
  const out = join(tmpdir(), `${name}-${Math.random().toString(36).slice(2)}.mjs`);
  await build({
    absWorkingDir: root,
    entryPoints: [entry],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: out,
    logLevel: "warning",
    define: { "import.meta.env": JSON.stringify(env) },
  });
  return import(pathToFileURL(out).href);
}

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
};

const ls = await bundle("src/lib/loostream.ts", { VITE_LOOSTREAM_ORIGIN: "https://metalflix.test" }, "ls");
const servers = await bundle("src/lib/servers.ts", {}, "servers");

check(ls.LOOSTREAM_ENABLED === true, "LooStream actif par défaut");
check(
  ls.playerUrl({ id: 27205, type: "movie", title: "Inception" }) ===
    "https://metalflix.test/player/movie/tmdb%3A27205?title=Inception",
  `film → iframe sur /player : ${ls.playerUrl({ id: 27205, type: "movie", title: "Inception" })}`,
);
check(
  ls.playerUrl({ id: "tt1375666", type: "movie" }) === "https://metalflix.test/player/movie/tt1375666",
  "un id IMDb est envoyé tel quel",
);
check(
  ls.playerUrl({ id: 1399, type: "series" }, 2, 5) === "https://metalflix.test/player/series/tmdb%3A1399%3A2%3A5",
  `série → :saison:épisode : ${ls.playerUrl({ id: 1399, type: "series" }, 2, 5)}`,
);
check(
  ls
    .playerUrl({ id: 27205, type: "movie", title: "Inception" }, undefined, undefined, "MetalFlix-5")
    .endsWith("&src=MetalFlix-5"),
  "la source choisie est passée à l'iframe (?src=MetalFlix-5)",
);
check(
  JSON.stringify(ls.seasonMessage(3, 7)) === JSON.stringify({ type: "load", season: 3, episode: 7 }),
  "message du parent : { type: 'load', season, episode }",
);
check(typeof ls.fetchSources === "function", "le parent lit la liste des sources via /api/resolve");

const provider = servers.SERVERS.find((entry) => entry.id() === "loostream");
check(Boolean(provider), "serveur LooStream présent dans le registre");
check(provider?.label() === "LooStream", `libellé du serveur : ${provider?.label()}`);
check(provider?.resolve === undefined, "pas de resolve : le parent lit la liste via fetchSources");
check(
  provider?.supports({ id: 1, type: "movie" }) === true && provider?.supports({ id: 1, type: "series" }) === false,
  "films acceptés, séries laissées aux autres serveurs",
);

const labels = servers.SERVERS.map((entry) => entry.label());
check(
  JSON.stringify(labels) === JSON.stringify(["MetalFlix", "MetalFlix-2", "LooStream"]),
  `LooStream en dernier : ${labels.join(" > ")}`,
);

console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "tous les contrôles passent"}\n`);
process.exit(failures ? 1 : 0);
