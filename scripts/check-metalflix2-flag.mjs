/**
 * Vérifie les feature flags du registre : `VITE_METALFLIX2=0` retire
 * « MetalFlix-2 », sans casser les serveurs qui restent. Vérifie aussi que les
 * séries restent sur MetalFlix et MetalFlix - 3 : MetalFlix-2 est un site de
 * films, il n'est pas proposé sur une série.
 *
 * `node scripts/check-metalflix2-flag.mjs`
 */
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "..");
const { build } = await import("esbuild");

async function registry(env = {}) {
  const tag = Object.values(env).join("-") || "defaut";
  const out = join(tmpdir(), `servers-${tag}-${Math.random().toString(36).slice(2)}.mjs`);
  await build({
    absWorkingDir: root,
    entryPoints: ["src/lib/servers.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: out,
    logLevel: "warning",
    // Vite remplace `import.meta.env` au build : on fait pareil ici.
    define: { "import.meta.env": JSON.stringify(env) },
  });
  return import(pathToFileURL(out).href);
}

const film = { id: 27205, title: "Inception", year: 2010, type: "movie" };
const series = { id: 66732, title: "Stranger Things", year: 2016, type: "series" };
const labelsFor = (module, subject) =>
  module.SERVERS.filter((provider) => provider.enabled() && provider.supports(subject)).map((provider) => provider.label());
const labels = (module) => labelsFor(module, film);

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
};

const on = await registry();
check(
  JSON.stringify(labels(on)) === JSON.stringify(["MetalFlix", "MetalFlix-2", "MetalFlix - 3", "MetalFlix - 4"]),
  `flags absents → ${JSON.stringify(labels(on))}`,
);

const offMf2 = await registry({ VITE_METALFLIX2: "0" });
check(
  JSON.stringify(labels(offMf2)) === JSON.stringify(["MetalFlix", "MetalFlix - 3", "MetalFlix - 4"]),
  `VITE_METALFLIX2=0 → ${JSON.stringify(labels(offMf2))}`,
);

check(offMf2.METALFLIX2_ENABLED === false && on.METALFLIX2_ENABLED === true, "l'état du flag MetalFlix-2 est exposé");
check(on.METALFLIX4_ENABLED === true, "MetalFlix - 4 est actif par défaut");
check(
  offMf2.nextServer("metalflix2", film) === "moviez",
  `serveur désactivé : bascule en dernier recours → ${offMf2.nextServer("metalflix2", film)}`,
);
check(
  on.nextServer("metalflix2", film) === "metalflix3",
  `bascule automatique vers le serveur suivant → ${on.nextServer("metalflix2", film)}`,
);
check(
  on.nextServer("moviez", film) === "metalflix2",
  `premier serveur → le suivant (${on.nextServer("moviez", film)})`,
);
check(
  on.SERVERS.map((provider) => provider.label()).join("|") === "MetalFlix|MetalFlix-2|MetalFlix - 3|MetalFlix - 4",
  `ordre conservé → ${on.SERVERS.map((provider) => provider.label()).join(" > ")}`,
);

// Une série n'a pas le serveur 2 : Zagziv ne publie que des films. Elle garde
// MetalFlix - 4 depuis que purstream lit les séries en HLS. Elle disparaît
// aussi de MetalFlix - 3 quand le relais manque.
check(
  JSON.stringify(labelsFor(on, series)) === JSON.stringify(["MetalFlix", "MetalFlix - 3", "MetalFlix - 4"]),
  `séries → ${JSON.stringify(labelsFor(on, series))}`,
);
check(
  on.nextServer("metalflix3", series) === "metalflix4",
  `série : MetalFlix - 3 → MetalFlix - 4 (${on.nextServer("metalflix3", series)})`,
);
check(
  on.nextServer("moviez", series) === "metalflix3",
  `série : le serveur suivant saute MetalFlix-2 → ${on.nextServer("moviez", series)}`,
);
check(
  on.fallbackServer("metalflix4", series, new Set(["metalflix4"])) === "metalflix3",
  `série : 4 en échec → 3 (${on.fallbackServer("metalflix4", series, new Set(["metalflix4"]))})`,
);
check(
  on.fallbackServer("metalflix3", series, new Set(["metalflix3", "metalflix4"])) === "moviez",
  `série : 3 et 4 en échec → MetalFlix, sans boucle (${on.fallbackServer("metalflix3", series, new Set(["metalflix3", "metalflix4"]))})`,
);
check(
  on.fallbackServer("metalflix4", series, new Set(["metalflix3", "metalflix4", "moviez"])) === null,
  `série : tous en échec → arrêt (${on.fallbackServer("metalflix4", series, new Set(["metalflix3", "metalflix4", "moviez"]))})`,
);
const noProxy = await registry({ VITE_PLAYER_PROXY: "" });
check(
  JSON.stringify(labelsFor(noProxy, series)) === JSON.stringify(["MetalFlix"]),
  `sans relais, une série ne garde que MetalFlix → ${JSON.stringify(labelsFor(noProxy, series))}`,
);
check(
  JSON.stringify(labels(noProxy)) === JSON.stringify(["MetalFlix", "MetalFlix-2"]),
  `sans relais, un film garde MetalFlix-2 → ${JSON.stringify(labels(noProxy))}`,
);

writeFileSync(
  join(tmpdir(), "metalflix2-flag.log"),
  `${JSON.stringify(labels(on))}\n${JSON.stringify(labelsFor(on, series))}\n`,
);
console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "tous les contrôles passent"}\n`);
process.exit(failures ? 1 : 0);
