/* Contrôles de bout en bout, sans vrai LooStream : un addon factice répond à
 * la place de l'addon, sur un port local. Lance le service, l'interroge, puis
 * vérifie la numérotation, la persistance, les trous, le filtre Direct et
 * l'état vide.
 *
 *   node test/check.mjs
 */

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const ADDON_PORT = 17002;
const APP_PORT = 17000;
const BASE = `http://127.0.0.1:${APP_PORT}`;

let failures = 0;
let checks = 0;

function check(condition, label) {
  checks += 1;
  if (condition) console.log(`✓ ${label}`);
  else {
    failures += 1;
    console.log(`✗ ${label}`);
  }
}

/* ── Addon factice ─────────────────────────────────────────────────────── */
const library = new Map();
library.set("movie:tt1000001", [
  {
    name: "Movix",
    description: "🏠 Proxy\nServeur: Movix\nLangue: VF\nQualité: 1080p",
    url: "http://127.0.0.1:17002/media/movix.m3u8",
  },
  {
    name: "Uqload",
    description: "🏠 Proxy\nServeur: Uqload\nLangue: VOSTFR\nQualité: 720p",
    url: "http://127.0.0.1:17002/media/uqload.m3u8",
  },
  {
    name: "Vidfast",
    description: "🚀 Direct\nLangue: VF",
    // Hébergé ailleurs que l'addon : un direct tiers doit être écarté.
    url: "http://127.0.0.1:17999/media/direct.m3u8",
  },
]);
library.set("movie:tt1000002", []);

const addon = createServer((req, res) => {
  const match = /^\/stream\/([^/]+)\/([^/]+)\.json/.exec(req.url ?? "");
  if (!match) {
    res.writeHead(404).end("{}");
    return;
  }
  const key = `${decodeURIComponent(match[1])}:${decodeURIComponent(match[2])}`;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ streams: library.get(key) ?? [] }));
});
await new Promise((resolve) => addon.listen(ADDON_PORT, "127.0.0.1", resolve));

/* ── Service MetalFlix ─────────────────────────────────────────────────── */
const dir = await mkdtemp(join(tmpdir(), "mf-map-"));
const env = {
  ...process.env,
  PORT: String(APP_PORT),
  LOOSTREAM_URL: `http://127.0.0.1:${ADDON_PORT}`,
  LOOSTREAM_ACCESS_KEY: "test-key",
  MAP_PATH: join(dir, "metalflix-map.json"),
  RETIRED_PATH: join(dir, "metalflix-retired.json"),
  CACHE_TTL_MS: "1",
  ALLOWED_FRAME_ORIGINS: "https://metalflix.test",
};

let service;
function startService() {
  service = spawn(process.execPath, ["server.mjs"], { env, stdio: ["ignore", "pipe", "pipe"] });
  service.stderr.on("data", (chunk) => process.stderr.write(`[service] ${chunk}`));
  return new Promise((resolve) => {
    service.stdout.on("data", (chunk) => {
      if (String(chunk).includes("http://127.0.0.1")) resolve();
    });
  });
}

async function stopService() {
  await new Promise((resolve) => {
    service.once("exit", resolve);
    service.kill();
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function resolve(type, id) {
  const response = await fetch(`${BASE}/api/resolve/${type}/${id}`);
  return { status: response.status, body: await response.json() };
}

await startService();
await wait(150);

/* 1 — le player seul contient vidéo, moteur HLS et sélecteur */
const playerPage = await fetch(`${BASE}/player/movie/tt1000001`);
const playerHtml = await playerPage.text();
check(playerPage.status === 200, "player : HTTP 200");
check(/<video[^>]+controls[^>]+playsinline/.test(playerHtml), "player : <video controls playsinline>");
check(playerHtml.includes("hls.min.js"), "player : moteur hls.js chargé dans l'iframe");
check(!playerHtml.includes('id="list"'), "player : aucun panneau de sources (le site liste les sources)");
check(!playerHtml.includes("FIXED"), "player : aucune entrée MetalFlix-1/2 en dur");
check(!/x-frame-options/i.test(playerPage.headers.get("x-frame-options") ?? ""), "player : aucun X-Frame-Options");
check(
  (playerPage.headers.get("content-security-policy") ?? "").includes("frame-ancestors 'self' https://metalflix.test"),
  "player : CSP autorise l'iframe du domaine",
);

/* 2 — un film renvoie MetalFlix-3, jamais MetalFlix-1 */
const first = await resolve("movie", "tt1000001");
check(first.status === 200, "resolve : HTTP 200");
check(first.body.sources.length === 2, `resolve : 2 sources proxifiées (${first.body.sources.length})`);
check(first.body.sources[0].label === "MetalFlix-3", `première source labellisée MetalFlix-3 (${first.body.sources[0].label})`);
check(!first.body.sources.some((s) => s.label === "MetalFlix-1"), "aucune source labellisée MetalFlix-1");

/* 3 — deux sources distinctes : MetalFlix-3 et MetalFlix-4 */
check(
  JSON.stringify(first.body.sources.map((s) => s.label)) === JSON.stringify(["MetalFlix-3", "MetalFlix-4"]),
  `deux sources distinctes → ${first.body.sources.map((s) => s.label).join(", ")}`,
);

/* 6 — aucun flux Direct */
check(!JSON.stringify(first.body).includes("direct"), "aucun flux Direct proposé");
check(first.body.sources.every((s) => s.stream.startsWith("/api/stream/")), "les flux passent par un jeton opaque");

/* 4 — rechargement : mêmes numéros */
const again = await resolve("movie", "tt1000001");
check(
  JSON.stringify(again.body.sources.map((s) => [s.label, s.server])) ===
    JSON.stringify(first.body.sources.map((s) => [s.label, s.server])),
  "rechargement : mêmes numéros pour les mêmes serveurs",
);

/* 5 — une source retirée laisse un trou */
library.set("movie:tt1000001", [
  {
    name: "Uqload",
    description: "🏠 Proxy\nLangue: VOSTFR\nQualité: 720p",
    url: "http://127.0.0.1:17002/media/uqload.m3u8",
  },
  {
    name: "Streamtape",
    description: "☁️ MFP\nLangue: VF\nQualité: 1080p",
    url: "http://127.0.0.1:17002/media/streamtape.m3u8",
  },
]);
await wait(20);
const afterRemoval = await resolve("movie", "tt1000001");
check(
  afterRemoval.body.sources.find((s) => s.server === "Uqload")?.label === "MetalFlix-4",
  `source gardée garde son numéro (${afterRemoval.body.sources.find((s) => s.server === "Uqload")?.label})`,
);
check(
  afterRemoval.body.sources.find((s) => s.server === "Streamtape")?.label === "MetalFlix-5",
  `nouvelle source prend le numéro libre suivant (${afterRemoval.body.sources.find((s) => s.server === "Streamtape")?.label})`,
);
check(!afterRemoval.body.sources.some((s) => s.number === 3), "le numéro 3 reste un trou");

/* Persistance sur disque */
const mapFile = JSON.parse(await readFile(env.MAP_PATH, "utf8"));
check(Boolean(mapFile.titles["movie:tt1000001"]), "carte écrite dans config/metalflix-map.json");
check(
  Object.values(mapFile.titles["movie:tt1000001"]).sort().join(",") === "4,5",
  `carte : numéros 4 et 5 seulement (${Object.values(mapFile.titles["movie:tt1000001"]).sort().join(",")})`,
);

/* Redémarrage : la carte est relue, rien ne bouge */
await stopService();
await startService();
await wait(150);
const afterRestart = await resolve("movie", "tt1000001");
check(
  JSON.stringify(afterRestart.body.sources.map((s) => [s.server, s.label])) ===
    JSON.stringify(afterRemoval.body.sources.map((s) => [s.server, s.label])),
  "redémarrage : numéros conservés",
);

/* 8 — titre sans source : 404 + état vide, page intacte */
const empty = await resolve("movie", "tt1000002");
check(empty.status === 404 && empty.body.empty === true, `titre sans source → 404 (${empty.status})`);
check(playerHtml.includes("Aucune source disponible"), "player : état « Aucune source disponible » présent");
const emptyPlayer = await fetch(`${BASE}/player/movie/tt1000002`);
check(emptyPlayer.status === 200, `player d'un titre sans source : HTTP ${emptyPlayer.status}`);

/* Jeton opaque résolu, URL brute absente du JSON */
check(!JSON.stringify(first.body).includes("17002/media"), "aucune URL d'hébergeur dans la réponse");

/* Embed */
const embed = await fetch(`${BASE}/embed/movie/tt1000001`);
const embedHtml = await embed.text();
check(embedHtml.includes("<iframe") && embedHtml.includes("/player/movie/tt1000001"), "embed : code iframe prêt à coller");
check(embedHtml.includes("allowfullscreen"), "embed : allowfullscreen présent");

/* Badge : type ou id invalide */
const bad = await resolve("movie", "42");
check(bad.status === 400, `id invalide → 400 (${bad.status})`);

await stopService();
addon.close();
await rm(dir, { recursive: true, force: true });

console.log(`\n${checks - failures}/${checks} contrôles passent`);
process.exit(failures ? 1 : 0);
