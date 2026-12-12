// Contrôle après déploiement : le relais public sert-il vraiment MetalFlix-3
// et MetalFlix - 4 ?
//
// Sans ce test, un Worker resté sur une ancienne version rend le site muet pour
// un serveur, sans que la publication échoue. Le script demande les 1 024
// premiers octets des films et exige un 206 vidéo. Pour la série purstream, il
// exige la 302 vers la playlist HLS.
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

// Une série ne renvoie pas d'octets : le Worker rend la playlist HLS au
// navigateur. Le contrôle vérifie donc la 302 et l'extension de la cible.
{
  const url = `${base}/api/stream/metalflix4/media?title=Breaking%20Bad&year=2008&type=series&season=1&episode=1`;
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 25_000);
  try {
    const res = await fetch(url, { redirect: "manual", signal: abort.signal });
    const location = res.headers.get("location") || "";
    if (res.status !== 302 || !/\.m3u8/i.test(location)) {
      failures += 1;
      console.error(`[smoke] ECHEC série Breaking Bad (MetalFlix - 4) : ${res.status} ${location ? "cible sans .m3u8" : "sans Location"}`);
    } else {
      console.log("[smoke] OK série Breaking Bad (MetalFlix - 4) : 302 playlist HLS");
    }
  } catch (error) {
    failures += 1;
    console.error(`[smoke] ECHEC série Breaking Bad (MetalFlix - 4) : ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    clearTimeout(timer);
  }
}

// Chrome ouvre plusieurs requêtes Range en parallèle : deux appels simultanés
// ne doivent pas se partager une promesse (Cloudflare rend alors une 500).
{
  const url = `${base}/api/stream/metalflix4/media?slug=999999-malfaisante&title=Malfaisante&year=2026&type=movie`;
  const one = async () => {
    const res = await fetch(url, { headers: { Range: "bytes=0-1023" } });
    return { status: res.status, bytes: (await res.arrayBuffer()).byteLength };
  };
  try {
    const [a, b] = await Promise.all([one(), one()]);
    if (a.status !== 206 || b.status !== 206 || a.bytes < 1024 || b.bytes < 1024) {
      failures += 1;
      console.error(`[smoke] ECHEC deux lectures simultanées : ${a.status}/${b.status}, ${a.bytes}/${b.bytes} octets`);
    } else {
      console.log("[smoke] OK deux lectures simultanées (MetalFlix - 4)");
    }
  } catch (error) {
    failures += 1;
    console.error(`[smoke] ECHEC deux lectures simultanées : ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (failures) process.exit(1);
