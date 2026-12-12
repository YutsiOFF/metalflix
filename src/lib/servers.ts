/**
 * Registre des serveurs de lecture.
 *
 * Le lecteur ne connaît que ce registre : l'ordre des serveurs, leur libellé
 * exact et leur disponibilité. Ajouter une source ne touche ni PlayerModal ni
 * les autres serveurs.
 */
import { health, resolveFilm, type PlaybackFilm, type ProviderHealth, type Resolution } from "./metalflix2";
import { LOOSTREAM_ENABLED } from "./loostream";

export { LOOSTREAM_ENABLED };

export type ServerId = "moviez" | "vfstream" | "metalflix2" | "loostream";

export interface ServerFilm extends PlaybackFilm {
  type: "movie" | "series";
  anime?: boolean;
}

export interface PlaybackProvider {
  id(): ServerId;
  /** Libellé affiché dans le sélecteur, exactement tel quel. */
  label(): string;
  /** Feature flag : un serveur désactivé disparaît du sélecteur. */
  enabled(): boolean;
  supports(film: ServerFilm): boolean;
  /** Absent quand le serveur lit nativement (notre lecteur MetalFlix). */
  resolve?: (film: PlaybackFilm, options?: { force?: boolean }) => Promise<Resolution>;
  health?: () => ProviderHealth;
}

/**
 * Feature flag de MetalFlix-2 : `VITE_METALFLIX2=0` le retire du sélecteur sans
 * toucher au reste. Activé par défaut dans le build du site.
 */
const ENV = (import.meta.env ?? {}) as Record<string, string | undefined>;
export const METALFLIX2_ENABLED = (ENV.VITE_METALFLIX2 ?? "1") !== "0";

const moviezProvider: PlaybackProvider = {
  id: () => "moviez",
  label: () => "MetalFlix",
  enabled: () => true,
  supports: () => true,
};

const metalflix2Provider: PlaybackProvider = {
  id: () => "metalflix2",
  label: () => "MetalFlix-2",
  enabled: () => METALFLIX2_ENABLED,
  // Les séries ne sont pas dans la base Zagziv, et `support` dépend de l'index :
  // la page film interroge `loadSupports` avant d'afficher l'option.
  supports: (film) => film.type === "movie" && !film.anime,
  resolve: resolveFilm,
  health,
};

/**
 * LooStream : addon auto-hébergé, rendu par notre page /player. Le sélecteur de
 * sources (MetalFlix-3 … MetalFlix-12) vit dans cette page, pas ici.
 * `VITE_LOOSTREAM=0` le retire du sélecteur.
 */
const loostreamProvider: PlaybackProvider = {
  id: () => "loostream",
  label: () => "LooStream",
  enabled: () => LOOSTREAM_ENABLED,
  // Le relais et le lecteur du site sont faits pour les films.
  supports: (film) => film.type === "movie" && !film.anime,
};

/** Ordre du sélecteur : MetalFlix, MetalFlix-2, puis LooStream. */
export const SERVERS: PlaybackProvider[] = [moviezProvider, metalflix2Provider, loostreamProvider];

export function providerOf(id: ServerId): PlaybackProvider {
  return SERVERS.find((provider) => provider.id() === id) ?? moviezProvider;
}

/** Ce qu'il faut d'un titre pour savoir si un serveur peut le lire. */
export type ServerSubject = Pick<ServerFilm, "id" | "type" | "anime">;

/**
 * Serveur retenu par titre : une reprise (« Reprendre », rail « En cours »)
 * doit redémarrer là où le film tournait, pas sur le premier de la liste.
 * Rangé par titre, donc un film vu sur MetalFlix-2 le rouvre sur MetalFlix-2.
 */
const SERVER_CHOICE_KEY = "metalflix:server:";

function choiceKey(film: ServerSubject): string {
  return `${SERVER_CHOICE_KEY}${film.type}:${film.id}`;
}

/** Le dernier serveur de ce titre, s'il est encore disponible pour lui. */
export function readServerChoice(film: ServerSubject): ServerId | null {
  try {
    const raw = localStorage.getItem(choiceKey(film));
    if (!raw) return null;
    const provider = SERVERS.find((entry) => entry.id() === raw);
    if (!provider || !provider.enabled() || !provider.supports(film as ServerFilm)) return null;
    return provider.id();
  } catch {
    return null;
  }
}

/** Note le serveur utilisé, pour la prochaine ouverture de ce titre. */
export function saveServerChoice(film: ServerSubject, id: ServerId): void {
  try {
    localStorage.setItem(choiceKey(film), id);
  } catch {
    /* Navigation privée : le choix ne survit pas, la lecture reste correcte. */
  }
}

/** Serveur suivant de la liste (bascule automatique en cas d'échec). */
export function nextServer(id: ServerId, film: ServerFilm): ServerId {
  const available = SERVERS.filter((provider) => provider.enabled() && provider.supports(film));
  if (!available.length) return "moviez";
  const at = available.findIndex((provider) => provider.id() === id);
  return available[(at + 1) % available.length].id();
}
