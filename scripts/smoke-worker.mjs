// Contrôle après déploiement : le relais public sert-il vraiment MetalFlix-3
// et MetalFlix - 4 ?
//
// Sans ce test, un Worker resté sur une ancienne version rend le site muet pour
// un serveur, sans que la publication échoue. Le script demande les 1 024
// premiers octets d'un film et d'un épisode connus, et exige un 206 vidéo pour
// chacun.
//
// Run: node scripts/smoke-worker.mjs
// Base modifiable pour un test local : PLAYER_PROXY=http://127.0.0.1:8787
const base = (process.env.PLAYER_PROXY || "https://metalflix-player.yutsi-metalflix.workers.dev").replace(/\/+$/, "");

const targets = [
  {
    name: "film Meteors",
    url: `${base}/api/stream/metalflix3/media?slug=meteors-2025&title=Meteors&year=2025&tmdbId=1258683`,
  },
  {
    name: "série Breaking Bad S1E1",
    url: `${base}/api/stream/metalflix3/media?title=Breaking%20Bad&year=2008&tmdbId=1396&type=series&season=1&episode=1`,
  },
  {
    name: "film Malfaisante (MetalFlix - 4)",
    url: `${base}/api/stream/metalflix4/media?slug=999999-malfaisante&title=Malfaisante&year=2026&type=movie`,
  },
];

let failures = 0;

for (const target of targets) {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 25_000);
  try {
    const res = await fetch(target.url, { headers: { Range: "bytes=0-1023" }, signal: abort.signal });
    const type = res.headers.get("content-type") || "";
    const bytes = (await res.arrayBuffer()).byteLength;
    if (res.status !== 206 || !/^video\//i.test(type) || bytes < 1024) {
      failures += 1;
      console.error(`[smoke] ECHEC ${target.name} : ${res.status} ${type || "sans type"}, ${bytes} octets`);
    } else {
      console.log(`[smoke] OK ${target.name} : 206 ${type}, ${bytes} octets`);
    }
  } catch (error) {
    failures += 1;
    console.error(`[smoke] ECHEC ${target.name} : ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

if (failures) process.exit(1);
