/**
 * Vérifie les feature flags du registre : `VITE_METALFLIX2=0` retire
 * « MetalFlix-2 », `VITE_LOOSTREAM=0` retire « LooStream », sans casser les
 * serveurs qui restent.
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
  const tag = Object.keys(env).length ? Object.values(env).join("-") : "defaut";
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
const labels = (module) =>
  module.SERVERS.filter((provider) => provider.enabled() && provider.supports(film)).map((provider) => provider.label());

let failures = 0;
const check = (ok, message) => {
  console.log(`${ok ? "✓" : "✗"} ${message}`);
  if (!ok) failures += 1;
};

const on = await registry();
check(
  JSON.stringify(labels(on)) === JSON.stringify(["MetalFlix", "MetalFlix-2", "LooStream"]),
  `flags absents → ${JSON.stringify(labels(on))}`,
);

const offMf2 = await registry({ VITE_METALFLIX2: "0" });
check(
  JSON.stringify(labels(offMf2)) === JSON.stringify(["MetalFlix", "LooStream"]),
  `VITE_METALFLIX2=0 → ${JSON.stringify(labels(offMf2))}`,
);

const offLs = await registry({ VITE_LOOSTREAM: "0" });
check(
  JSON.stringify(labels(offLs)) === JSON.stringify(["MetalFlix", "MetalFlix-2"]),
  `VITE_LOOSTREAM=0 → ${JSON.stringify(labels(offLs))}`,
);

check(offMf2.METALFLIX2_ENABLED === false && on.METALFLIX2_ENABLED === true, "l'état du flag MetalFlix-2 est exposé");
check(offLs.LOOSTREAM_ENABLED === false && on.LOOSTREAM_ENABLED === true, "l'état du flag LooStream est exposé");
check(
  offMf2.nextServer("metalflix2", film) === "moviez",
  `serveur désactivé : bascule en dernier recours → ${offMf2.nextServer("metalflix2", film)}`,
);
check(
  on.nextServer("metalflix2", film) === "loostream",
  `bascule automatique vers le serveur suivant → ${on.nextServer("metalflix2", film)}`,
);
check(
  on.nextServer("loostream", film) === "moviez",
  `dernier serveur → retour au premier (${on.nextServer("loostream", film)})`,
);
check(
  on.SERVERS.map((provider) => provider.label()).join("|") === "MetalFlix|MetalFlix-2|LooStream",
  `ordre conservé → ${on.SERVERS.map((provider) => provider.label()).join(" > ")}`,
);

writeFileSync(join(tmpdir(), "metalflix2-flag.log"), `${JSON.stringify(labels(on))}\n${JSON.stringify(labels(offMf2))}\n`);
console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "tous les contrôles passent"}\n`);
process.exit(failures ? 1 : 0);
