// Contrôle après déploiement : le relais public sert-il vraiment MetalFlix-3 ?
//
// Sans ce test, un Worker resté sur une ancienne version rend le site muet pour
// le serveur 3, sans que la publication échoue. Le script demande les 1 024
// premiers octets d'un film connu et exige un 206 vidéo.
//
// Run: node scripts/smoke-worker.mjs
// Base modifiable pour un test local : PLAYER_PROXY=http://127.0.0.1:8787
const base = (process.env.PLAYER_PROXY || "https://metalflix-player.yutsi-metalflix.workers.dev").replace(/\/+$/, "");
const url = `${base}/api/stream/metalflix3/media?slug=meteors-2025&title=Meteors&year=2025&tmdbId=1258683`;

const abort = new AbortController();
const timer = setTimeout(() => abort.abort(), 25_000);

try {
  const res = await fetch(url, { headers: { Range: "bytes=0-1023" }, signal: abort.signal });
  const type = res.headers.get("content-type") || "";
  const bytes = (await res.arrayBuffer()).byteLength;
  if (res.status !== 206 || !/^video\//i.test(type) || bytes < 1024) {
    console.error(`[smoke] ECHEC : ${res.status} ${type || "sans type"}, ${bytes} octets`);
    process.exit(1);
  }
  console.log(`[smoke] OK : 206 ${type}, ${bytes} octets`);
} catch (error) {
  console.error(`[smoke] ECHEC : ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
} finally {
  clearTimeout(timer);
}
