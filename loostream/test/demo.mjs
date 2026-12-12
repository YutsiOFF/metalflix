/* Démo locale : un addon factice + le service, pour regarder /player dans un
 * navigateur sans vrai LooStream. Flux de test public, proxifié comme le fera
 * l'addon.
 *
 *   node test/demo.mjs
 */

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/* Ports de production : l'addon sur 7002, le service sur 7000. Le site les
 * atteint par son proxy /player et /api (voir vite.config.ts). */
const ADDON_PORT = Number(process.env.DEMO_ADDON_PORT ?? 7002);
const APP_PORT = Number(process.env.DEMO_APP_PORT ?? 7000);
const STREAM = "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8";

const STREAMS = [
  {
    name: "Movix",
    description: "🏠 Proxy\nServeur: Movix\nLangue: VF\nQualité: 1080p",
    url: STREAM,
  },
  {
    name: "Uqload",
    description: "🏠 Proxy\nServeur: Uqload\nLangue: VOSTFR\nQualité: 720p",
    url: STREAM,
  },
  {
    name: "Streamtape",
    description: "☁️ MFP\nServeur: Streamtape\nLangue: VF\nQualité: 1080p",
    url: STREAM,
  },
  {
    name: "Vidfast",
    description: "🚀 Direct\nLangue: VF\nQualité: 1080p",
    url: STREAM,
  },
];

createServer((req, res) => {
  const match = /^\/stream\/([^/]+)\/([^/]+)\.json/.exec(req.url ?? "");
  if (!match) {
    res.writeHead(404).end("{}");
    return;
  }
  const id = decodeURIComponent(match[2]);
  const streams = id === "tt0000000" ? [] : STREAMS;
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ streams }));
}).listen(ADDON_PORT, "127.0.0.1");

const dir = await mkdtemp(join(tmpdir(), "mf-demo-"));
const service = spawn(process.execPath, ["server.mjs"], {
  env: {
    ...process.env,
    PORT: String(APP_PORT),
    LOOSTREAM_URL: `http://127.0.0.1:${ADDON_PORT}`,
    MAP_PATH: join(dir, "metalflix-map.json"),
    RETIRED_PATH: join(dir, "metalflix-retired.json"),
    ALLOWED_FRAME_ORIGINS: "http://127.0.0.1:5199,http://localhost:5199,http://127.0.0.1:5173,http://localhost:5173",
  },
  stdio: "inherit",
});

service.on("exit", (code) => process.exit(code ?? 0));
