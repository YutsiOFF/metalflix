/**
 * Vérifie le feature flag du registre : `VITE_METALFLIX2=0` doit retirer
 * « MetalFlix-2 » du sélecteur, sans casser les deux autres serveurs.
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

async function registry(flag) {
  const out = join(tmpdir(), `servers-${flag}-${process.pid}.mjs`);
  await build({
    absWorkingDir: root,
    entryPoints: ["src/lib/servers.ts"],
    bundle: true,
    platform: "node",
    format: "esm",
    outfile: out,
    logLevel: "warning",
    // Vite remplace `import.meta.env` au build : on fait pareil ici.
    define: { "import.meta.env": flag === null ? "{}" : `{"VITE_METALFLIX2":${JSON.stringify(flag)}}` },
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

const on = await registry(null);
check(JSON.stringify(labels(on)) === JSON.stringify(["MetalFlix", "VFStream", "MetalFlix-2"]), `flag absent → ${JSON.stringify(labels(on))}`);

const off = await registry("0");
check(JSON.stringify(labels(off)) === JSON.stringify(["MetalFlix", "VFStream"]), `flag à 0 → ${JSON.stringify(labels(off))}`);

check(off.METALFLIX2_ENABLED === false && on.METALFLIX2_ENABLED === true, "l'état du flag est exposé au lecteur");
check(
  off.nextServer("metalflix2", film) === "moviez",
  `bascule automatique en dernier recours → ${off.nextServer("metalflix2", film)}`,
);
check(
  on.SERVERS.map((provider) => provider.label()).join("|") === "MetalFlix|VFStream|MetalFlix-2",
  `ordre conservé → ${on.SERVERS.map((provider) => provider.label()).join(" > ")}`,
);

// Le module ne doit pas embarquer de secret ni d'identifiant d'API.
writeFileSync(join(tmpdir(), "metalflix2-flag.log"), `${JSON.stringify(labels(on))}\n${JSON.stringify(labels(off))}\n`);
console.log(`\n${failures ? `${failures} contrôle(s) en échec` : "tous les contrôles passent"}\n`);
process.exit(failures ? 1 : 0);
