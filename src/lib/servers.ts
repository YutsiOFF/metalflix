/**
 * Registre des serveurs de lecture.
 *
 * Le lecteur ne connaît que ce registre : l'ordre des serveurs, leur libellé
 * exact et leur disponibilité. Ajouter une source ne touche ni PlayerModal ni
 * les autres serveurs.
 */
import { health, resolveFilm, type PlaybackFilm, type ProviderHealth, type Resolution } from "./metalflix2";
import { PLAYER_PROXY } from "./moviez";

export type ServerId = "moviez" | "vfstream" | "metalflix2" | "metalflix3" | "metalflix4";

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

/**
 * Feature flag de MetalFlix-3 : `VITE_METALFLIX3=0` le retire du sélecteur.
 * Sans relais, la route n'existe pas : le serveur disparaît aussi.
 */
export const METALFLIX3_ENABLED = (ENV.VITE_METALFLIX3 ?? "1") !== "0" && Boolean(PLAYER_PROXY);

/**
 * Feature flag de MetalFlix - 4 : `VITE_METALFLIX4=0` le retire du sélecteur.
 * Sans relais, la route n'existe pas : le serveur disparaît aussi.
 */
export const METALFLIX4_ENABLED = (ENV.VITE_METALFLIX4 ?? "1") !== "0" && Boolean(PLAYER_PROXY);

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
  // Zagziv ne publie que des films : ce serveur n'est pas proposé sur une
  // série. Le libellé « Film uniquement » le dit dans la fiche. Pour un film,
  // `supports` dépend de l'index : la page film interroge `loadSupports` avant
  // de l'afficher.
  supports: (film) => !film.anime && film.type === "movie",
  resolve: resolveFilm,
  health,
};

/**
 * MetalFlix-3 — MP4 progressif de miaw.tv. La résolution se fait dans le
 * Worker (`/api/stream/metalflix3`) : la page ne connaît que la route.
 */
const metalflix3Provider: PlaybackProvider = {
  id: () => "metalflix3",
  label: () => "MetalFlix - 3",
  enabled: () => METALFLIX3_ENABLED,
  supports: (film) => !film.anime,
};

/**
 * MetalFlix - 4 — purstream.eat. Les films sont en MP4, les séries en HLS.
 * La résolution est faite dans le Worker (`/api/stream/metalflix4`) : la page
 * ne connaît que la route. Le HLS d'une série passe par le cadre isolé.
 */
const metalflix4Provider: PlaybackProvider = {
  id: () => "metalflix4",
  label: () => "MetalFlix - 4",
  enabled: () => METALFLIX4_ENABLED,
  supports: (film) => !film.anime,
};

/** Ordre du sélecteur : MetalFlix, MetalFlix-2, MetalFlix - 3, MetalFlix - 4. */
export const SERVERS: PlaybackProvider[] = [
  moviezProvider,
  metalflix2Provider,
  metalflix3Provider,
  metalflix4Provider,
];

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

/**
 * Serveur de secours après un échec, sans jamais revenir sur un serveur déjà
 * essayé pour ce titre et cet épisode. `null` signifie qu'il ne reste rien :
 * le lecteur affiche une erreur au lieu de faire 3 ↔ 4 à l'infini.
 */
export function fallbackServer(
  id: ServerId,
  film: ServerFilm,
  failed: ReadonlySet<ServerId>,
): ServerId | null {
  const available = SERVERS.filter((provider) => provider.enabled() && provider.supports(film));
  if (!available.length) return null;
  // Une série purstream préfère MetalFlix - 3, qui lit les séries.
  if (
    id === "metalflix4" &&
    film.type === "series" &&
    available.some((provider) => provider.id() === "metalflix3") &&
    !failed.has("metalflix3")
  ) {
    return "metalflix3";
  }
  const at = available.findIndex((provider) => provider.id() === id);
  for (let step = 1; step <= available.length; step += 1) {
    const candidate = available[(Math.max(0, at) + step) % available.length];
    if (!candidate || candidate.id() === id) continue;
    // 2 et 3 partagent la source miaw : inutile de rejouer le même fichier.
    if (id === "metalflix2" && film.type === "series" && candidate.id() === "metalflix3") continue;
    if (failed.has(candidate.id())) continue;
    return candidate.id();
  }
  return null;
}
