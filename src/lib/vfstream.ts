/**
 * VFStream — deuxième source de lecture.
 *
 * `db.vfstream.eu.cc/data.json` liste les films (10 000+) et, pour chacun, les
 * URL d'embed de chaque hébergeur qui le possède. On lit cette liste nous-mêmes
 * et on monte l'embed choisi dans NOTRE cadre de lecteur : la page VF-PLAYER
 * (recherche TMDB, barre latérale, loader, clé d'API) ne charge jamais, le
 * spectateur garde l'habillage de MetalFlix.
 *
 * Films uniquement : la base ne contient ni série ni saison, donc les séries et
 * les animes restent sur Moviez.
 */

const DB_URL = "https://db.vfstream.eu.cc/data.json";

export interface VfServer {
  /** Nom de l'hébergeur, sans le suffixe publicité (« Uqload Vidéo 8 »). */
  name: string;
  /** URL d'embed, montée telle quelle dans notre iframe. */
  url: string;
  /** L'hébergeur annonce lui-même « pas de publicité ». */
  premium: boolean;
}

export interface VfTitle {
  title: string;
  poster: string;
  servers: VfServer[];
}

interface VfRow {
  title?: string;
  poster?: string;
  players?: { player_name?: string; stream_url?: string }[];
}

/**
 * La clé de rapprochement de VFStream (accents et ponctuation retirés), plus
 * l'année que nos titres portent parfois : « Protector 2026 » = « Protector ».
 */
export function vfKey(title: string): string {
  return title
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\b(?:19|20)\d{2}\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

/** Leur page verrouille ces deux-là : elles ne lisent pas en iframe. */
const RESTRICTED = /(vid[ée]o hd|coflix)/i;
const PREMIUM = /(pas de publicit|sans pub)/i;

function toTitle(row: VfRow): VfTitle | null {
  const title = row.title?.trim();
  if (!title) return null;

  const servers: VfServer[] = [];
  for (const player of row.players ?? []) {
    const raw = player.player_name?.trim() ?? "";
    const url = player.stream_url?.trim() ?? "";
    if (!url || !/^https?:\/\//i.test(url)) continue;
    if (RESTRICTED.test(raw)) continue;
    // « Uqload Vidéo 8 / Le serveur vidéo contient… » : seul le nom compte.
    const name = raw.split("/")[0].trim() || "Lecteur";
    if (servers.some((server) => server.name === name)) continue;
    servers.push({ name, url, premium: PREMIUM.test(raw) });
  }
  if (!servers.length) return null;

  // Les hébergeurs sans publicité d'abord : c'est ce que VFStream privilégie.
  servers.sort((a, b) => Number(b.premium) - Number(a.premium));
  return { title, poster: row.poster?.trim() ?? "", servers };
}

let indexPromise: Promise<Map<string, VfTitle>> | null = null;

/** Toute la base, une seule fois par visite (20 Mo, ~2 Mo compressés). */
export function loadVfIndex(): Promise<Map<string, VfTitle>> {
  if (indexPromise) return indexPromise;
  indexPromise = fetch(DB_URL, { headers: { accept: "application/json" } })
    .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`VFStream a répondu ${res.status}`))))
    .then((rows: VfRow[]) => {
      const index = new Map<string, VfTitle>();
      for (const row of rows) {
        const entry = toTitle(row);
        if (!entry) continue;
        const key = vfKey(entry.title);
        if (key && !index.has(key)) index.set(key, entry);
      }
      return index;
    })
    .catch((error: unknown) => {
      // Une panne réseau ne condamne pas la visite : le prochain essai refait
      // la requête.
      indexPromise = null;
      throw error;
    });
  return indexPromise;
}

/**
 * Correspondance exacte d'abord, puis le seul titre qui commence ou finit par la
 * même clé (« Gladiator » / « Gladiator II » restent distincts) ; plusieurs
 * candidats = rien, mieux vaut aucun film qu'un mauvais.
 */
export function findVfTitle(index: Map<string, VfTitle>, title: string): VfTitle | null {
  const key = vfKey(title);
  if (!key) return null;

  const exact = index.get(key);
  if (exact) return exact;

  let hit: VfTitle | null = null;
  for (const [candidate, entry] of index) {
    const close =
      (candidate.startsWith(key) && candidate.length - key.length <= 3) ||
      (key.startsWith(candidate) && key.length - candidate.length <= 3);
    if (!close) continue;
    if (hit) return null;
    hit = entry;
  }
  return hit;
}
