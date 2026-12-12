/**
 * Frembed : catalogue et lecteur tiers, sans clé d'API.
 *
 * L'API publique ne rend qu'une adresse de lecteur (`/embed/movie/{id}`). Les
 * serveurs réels (Doodstream, Voe, Uqload…) vivent dans la page du lecteur, et
 * chaque emplacement (`link1` … `link7`, en VF, VOSTFR et VO) redirige vers un
 * hébergeur. Cette page n'ouvre pas ses données au navigateur (pas d'en-tête
 * CORS, référent exigé) : la liste passe donc par notre relais.
 *
 * Le site ne devine rien : il numérote les serveurs « MetalFlix-3 » … et ouvre
 * chacun dans notre cadre, avec l'emplacement déjà choisi.
 */
import { PLAYER_PROXY } from "./moviez";

const ENV = (import.meta.env ?? {}) as Record<string, string | undefined>;

/** `VITE_FREMBED=0` retire le serveur du sélecteur. */
export const FREMBED_ENABLED = (ENV.VITE_FREMBED ?? "1") !== "0";

/** Premier numéro libre : 1 et 2 restent à MetalFlix et MetalFlix-2. */
const FIRST_NUMBER = 3;
/** Numéro le plus haut jamais attribué. */
const LAST_NUMBER = 12;

export type FrembedLang = "VF" | "VOSTFR" | "VO";

/** Un serveur Frembed, déjà numéroté pour le sélecteur. */
export interface FrembedSource {
  /** « MetalFlix-3 », « MetalFlix-4 »… */
  label: string;
  number: number;
  /** Nom de l'hébergeur (« Doodstream », « Voe »…), affiché en infobulle. */
  server: string;
  domain: string;
  lang: FrembedLang;
  quality: string;
  /** Identifiant TMDB du titre et emplacement Frembed. */
  id: string;
  slot: string;
  /**
   * Notre page lecteur, servie par le relais : le fichier y est extrait et
   * relayé, donc elle se lit depuis n'importe quel site, sans rien installer.
   */
  frame: string;
}

interface WireSource {
  id: string;
  slot: string;
  lang: FrembedLang;
  host: string;
  domain: string;
  quality: string;
  frame: string;
}

/** Numéros déjà donnés : un serveur garde le sien, un trou reste un trou. */
const NUMBERS_KEY = "metalflix:frembed:numbers";

type NumberMap = Record<string, number>;

function readNumbers(): NumberMap {
  try {
    const raw = localStorage.getItem(NUMBERS_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const map: NumberMap = {};
    for (const [key, value] of Object.entries(parsed as NumberMap)) {
      if (typeof value === "number" && value >= FIRST_NUMBER && value <= LAST_NUMBER) map[key] = value;
    }
    return map;
  } catch {
    return {};
  }
}

function saveNumbers(map: NumberMap): void {
  try {
    localStorage.setItem(NUMBERS_KEY, JSON.stringify(map));
  } catch {
    /* Navigation privée : la numérotation reste celle de la session. */
  }
}

/** Clé stable d'un serveur : l'hébergeur et la langue, jamais l'emplacement. */
function numberKey(source: WireSource): string {
  return `${source.host}|${source.lang}`;
}

/**
 * Attribue un numéro à chaque serveur inconnu, dans l'ordre reçu, sans jamais
 * reprendre un numéro déjà donné à un autre serveur.
 */
function numberSources(list: WireSource[]): FrembedSource[] {
  const map = readNumbers();
  const taken = new Set(Object.values(map));
  let next = FIRST_NUMBER;
  let dirty = false;
  for (const source of list) {
    const key = numberKey(source);
    if (map[key]) continue;
    while (taken.has(next)) next += 1;
    if (next > LAST_NUMBER) continue;
    map[key] = next;
    taken.add(next);
    dirty = true;
  }
  if (dirty) saveNumbers(map);
  return list
    .map((source) => ({ source, number: map[numberKey(source)] }))
    .filter((entry): entry is { source: WireSource; number: number } => Boolean(entry.number))
    .sort((left, right) => left.number - right.number)
    .map(({ source, number }) => ({
      label: `MetalFlix-${number}`,
      number,
      server: source.host,
      domain: source.domain,
      lang: source.lang,
      quality: source.quality,
      id: source.id,
      slot: source.slot,
      frame: `${PLAYER_PROXY}/fb/p/${encodeURIComponent(source.id)}?s=${encodeURIComponent(source.slot)}`,
    }));
}

/** Le fichier trouvé par le relais : il se lit dans notre lecteur. */
export interface FrembedStream {
  url: string;
  referer: string;
  kind: "hls" | "mp4";
}

/**
 * Demande au relais le fichier d'un serveur. Le relais extrait l'adresse de la
 * page de l'hébergeur ; ensuite c'est notre `<video>` qui joue, comme pour les
 * autres serveurs.
 */
export async function resolveStream(source: FrembedSource): Promise<FrembedStream> {
  const query = new URLSearchParams({ id: source.id, slot: source.slot });
  const response = await fetch(`${PLAYER_PROXY}/fb/stream?${query}`, {
    headers: { accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(20000),
  });
  const payload = (await response.json().catch(() => null)) as
    | { url?: string; referer?: string; kind?: string; error?: string }
    | null;
  if (!response.ok || !payload?.url) {
    throw new Error(payload?.error || `relais ${response.status}`);
  }
  return {
    url: payload.url,
    referer: payload.referer || "",
    kind: payload.kind === "hls" ? "hls" : "mp4",
  };
}

/** Le relais en ligne connaît-il déjà notre page lecteur ? */
export async function relayReady(): Promise<boolean> {
  try {
    const response = await fetch(`${PLAYER_PROXY}/fb/ping`, {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Liste des serveurs du titre (MetalFlix-3 … MetalFlix-12), vide si aucun. */
export async function fetchSources(film: { id: number | string }): Promise<FrembedSource[]> {
  const id = String(film.id);
  if (!/^\d+$/.test(id)) return [];
  const response = await fetch(`${PLAYER_PROXY}/fb/movie/${id}`, {
    headers: { accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`frembed ${response.status}`);
  const payload = (await response.json()) as { sources?: WireSource[] };
  const list = Array.isArray(payload.sources) ? payload.sources : [];
  return numberSources(list.filter((source) => Boolean(source?.frame)));
}

/** Infobulle d'un serveur : hébergeur, langue et qualité. */
export function sourceTooltip(source: FrembedSource): string {
  return `${source.server} · ${source.lang} · ${source.quality}`;
}
