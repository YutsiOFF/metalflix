import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  Bookmark,
  BookmarkCheck,
  Check,
  Film,
  Play,
  X,
} from "lucide-react";
import {
  API_BASE,
  LANG_LABEL,
  NoStreamError,
  PLAYER_PROXY,
  loadEpisodes,
  loadAudio,
  languageName,
  type EpisodeIndex,
  animeSamaInfoUrl,
  animeSamaPlayerUrl,
  checkTitle,
  playerUrl,
  resolveStream,
  type MoviezLang,
  type MoviezStream,
} from "../lib/moviez";
import {
  castReady,
  castStream,
  isCasting,
  onCastChange,
  setCastMuted,
  setCastVolume,
  prepareCast,
  stopCasting,
} from "../lib/cast";
import { loadDetails, type TitleDetails } from "../lib/details";
import { loadBackdrops } from "../lib/artwork";
import { GENRE_LABEL, type Category, type GenreKey } from "../lib/catalog";
import { findVfTitle, loadVfIndex, type VfTitle } from "../lib/vfstream";
import { loadSupports, resolveFilm, type Resolution } from "../lib/metalflix2";
import { isTv } from "../lib/tv";
import {
  readServerChoice,
  saveServerChoice,
  SERVERS,
  fallbackServer,
  nextServer,
  providerOf,
  type ServerId,
} from "../lib/servers";
// Le HLS d'une série purstream est chargé dans un cadre isolé. Le document et
// son script vivent à part : la page ne peut pas lire ce CDN depuis son origine.
import { buildMetalflix4SeriesDoc } from "./metalflix4SeriesDoc";

export interface PlaySubject {
  id: number;
  type: "movie" | "series";
  title: string;
  poster?: string;
  year?: number | null;
  category?: Category;
  /** True for the anime shelf; drives which version opens first. */
  anime?: boolean;
  seasons?: number | null;
  languages?: string[];
  genres?: GenreKey[];
  /** Affichés sur l'écran de pause du lecteur (viennent de TMDB, via le site). */
  overview?: string;
  logo?: string;
  rating?: number;
  /** Anime-Sama titles carry a slug instead of a TMDB id. */
  source?: "moviez" | "animesama";
  slug?: string;
}

interface PlayerModalProps {
  subject: PlaySubject;
  onClose: () => void;
  /**
   * Set when the viewer resumes from the resume rail: start on that episode, at
   * the position they had reached (a 0–1 ratio, resolved against the duration
   * when the stream reports it).
   */
  initial?: { season: number; episode: number; progress?: number; seconds?: number };
  wanted?: boolean;
  done?: boolean;
  onToggleWatch?: (subject: PlaySubject) => void;
  onToggleDone?: () => void;
  onWatched?: (subject: PlaySubject, season: number, episode: number) => void;
  onProgress?: (update: { season: number; episode: number; ratio: number; seconds?: number }) => void;
  /**
   * Lecteur intégré à la page (vue lecture de la fiche) : il s'affiche dans cet
   * élément au lieu du plein écran ; la page montre les serveurs sous le cadre.
   */
  embed?: HTMLElement | null;
  /** Serveurs du titre, publiés à la page à chaque changement (mode intégré). */
  onServers?: (info: PlayerServersInfo) => void;
  /** Commandes envoyées par la page (choix du serveur, de la langue). */
  controlRef?: { current: PlayerControl | null };
}

const PLAYABLE: MoviezLang[] = ["vf", "vo", "vostfr", "multi"];

/**
 * Which version opens by default. Anime are Japanese first: Moviez advertises
 * a French version for almost all of them, so trusting that label put "VF" on
 * episodes playing in Japanese. Films and series keep French as the default.
 */
function preferredLang(anime?: boolean): MoviezLang {
  return anime ? "vo" : "vf";
}

/**
 * iOS has no Google Cast in any browser: its picker is AirPlay, which reaches
 * Apple TV and recent Samsung/LG/Sony sets.
 */
const isIOS = () =>
  typeof navigator !== "undefined" &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1));

/** "Margot Robbie" → "MR": we have no actor portraits, only names. */
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter((part) => /^[\p{L}\p{N}]/u.test(part))
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");

export interface PlayerServerEntry {
  id: string;
  label: string;
  tag?: string;
  active: boolean;
  /** État du serveur actif : en recherche, lu, ou en échec. */
  status: "checking" | "online" | "offline" | "idle";
  /** Serveur qui ne lit pas ce titre (ex. : films seulement, sur une série). */
  disabled?: boolean;
}
export interface PlayerServersInfo {
  servers: PlayerServerEntry[];
  languages: { value: string; label: string }[];
  lang: string;
}
export interface PlayerControl {
  setServer: (id: string) => void;
  setLang: (value: string) => void;
}

export default function PlayerModal({
  subject,
  onClose,
  initial,
  wanted = false,
  done = false,
  onToggleWatch,
  onToggleDone,
  onWatched,
  onProgress,
  embed = null,
  onServers,
  controlRef,
}: PlayerModalProps) {
  /**
   * The sheet comes first — trailer, plot, cast, then "Lecture" — because that
   * is the moment where a title gets picked or dropped. Resuming from the rail
   * skips it: the viewer already chose this film and wants their episode.
   */
  const [stage, setStage] = useState<"detail" | "play">(initial ? "play" : "detail");
  /** Menus / tiroir du lecteur ouverts : Échap les ferme avant de fermer le lecteur. */
  const uiOpenRef = useRef(false);
  const closeUiRef = useRef<() => void>(() => {});
  const [season, setSeason] = useState(initial?.season ?? 1);
  const [episode, setEpisode] = useState(initial?.episode ?? 1);
  const [lang, setLang] = useState<MoviezLang>("vf");
  const [status, setStatus] = useState<"loading" | "ready" | "unavailable" | "error">("loading");
  const [live, setLive] = useState<{ seasons?: number; languages?: string[] }>({});
  const [asSeasons, setAsSeasons] = useState<{ saison: string; versions: string[] }[]>([]);
  /** Audio Moviez detected in each file ("s:e" or "0:0" → ["en","fr"]). */
  const [audioMap, setAudioMap] = useState<Map<string, string[]>>(new Map());
  /** Qualities the stream offers (heights), and the one picked (-1 = auto). */
  const [levels, setLevels] = useState<number[]>([]);
  const [level, setLevel] = useState(-1);
  const hlsRef = useRef<{ currentLevel: number } | null>(null);
  /** Real real-world height of the picture, shown on the quality button. */
  const [height, setHeight] = useState(0);
  /** Real episode list from Moviez (series only); null until it answers. */
  const [episodeIndex, setEpisodeIndex] = useState<EpisodeIndex | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [details, setDetails] = useState<TitleDetails | null>(null);
  const [backdrop, setBackdrop] = useState("");
  /** The trailer only plays when asked for, in its own layer (see sheet). */
  const [trailerOpen, setTrailerOpen] = useState(false);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const [checkTick, setCheckTick] = useState(0);
  // Signed HLS URL for the title being played; null while it is being fetched.
  const [source, setSource] = useState<MoviezStream | null>(null);
  /** Deuxième source : les embeds VFStream, montés dans notre propre cadre. */
  /**
   * Serveur de lecture retenu : notre lecteur, VFStream, ou MetalFlix-2. Il est
   * repris de la dernière lecture de ce titre, pour qu'une reprise reparte sur
   * le même serveur et pas sur celui par défaut.
   */
  const [server, setServer] = useState<ServerId>(
    () => readServerChoice({ id: subject.id, type: subject.type, anime: subject.anime }) ?? "moviez",
  );
  const [vf, setVf] = useState<{ state: "idle" | "loading" | "ready" | "empty" | "error"; title: VfTitle | null }>({
    state: "idle",
    title: null,
  });
  /** Hébergeur retenu parmi ceux que VFStream propose pour ce film. */
  const [vfServer, setVfServer] = useState(0);
  /** Incrémenté par « Réessayer » : relance la lecture de la base sans attendre. */
  const [vfTry, setVfTry] = useState(0);
  /**
   * MetalFlix-2 : l'URL de lecture n'est pas prévisible, elle est résolue à la
   * demande (fiche → iframe → redirection du moteur).
   */
  const [mf2, setMf2] = useState<{ state: "idle" | "loading" | "ready" | "failed"; result: Resolution | null }>({
    state: "idle",
    result: null,
  });
  /** Le film est-il seulement dans la base Zagziv ? (index monté à la demande) */
  const [mf2Support, setMf2Support] = useState(false);
  /** Serveurs déjà en échec pour ce titre et cet épisode : aucune boucle 3 ↔ 4. */
  const failedServers = useRef(new Set<string>());
  /** Le serveur précédent était déjà la source miaw : 2 ↔ 3 ne recharge pas. */
  const miawServerRef = useRef(false);
  /** Relance explicite : re-résout en ignorant le cache. */
  const [mf2Force, setMf2Force] = useState(0);
  /** Une seule bascule automatique par film, pour ne jamais boucler. */
  const mf2Fallback = useRef("");
  /** Une seule re-résolution après un échec de cadre. */
  const mf2Reloads = useRef(0);
  /** Message discret quand un serveur a échoué et qu'on est passé au suivant. */
  const [notice, setNotice] = useState("");
  /** La playlist MetalFlix-2 n'a pas pu être lue : l'iframe du moteur reprend. */
  const [mf2Fail, setMf2Fail] = useState(false);
  /** Le HLS de MetalFlix - 4 a échoué et aucun autre serveur ne reste. */
  const [mf4SeriesError, setMf4SeriesError] = useState("");


  /**
   * Ce que le `<video>` joue. MetalFlix-2 publie une playlist HLS : quand
   * l'hébergeur du fichier n'autorise pas notre origine à la lire, elle passe
   * par le relais (playlist et segments réécrits, CORS ouvert, référent
   * d'intégration transmis). C'est ce qui rend la reprise de position possible :
   * le film tourne dans notre lecteur, pas dans un cadre étranger.
   */
  const mf2Stream = useMemo<MoviezStream | null>(() => {
    // Zagziv ne publie pas de séries : sur une série, MetalFlix-2 passe par le
    // MP4 miaw ci-dessous, comme MetalFlix - 3.
    const result = server === "metalflix2" && subject.type === "movie" && !mf2Fail ? mf2.result : null;
    if (!result?.stream_url) return null;
    const direct = result.stream_url;
    const hls =
      !result.stream_cors && PLAYER_PROXY
        ? `${PLAYER_PROXY}/as/hls?u=${encodeURIComponent(direct)}&r=${encodeURIComponent(
            `${result.embed_origin || `https://${result.host}`}/`,
          )}`
        : direct;
    return { hls, duration: null };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, mf2, mf2Fail]);

  /**
   * MetalFlix - 3, et MetalFlix-2 sur une série : miaw est la seule source qui
   * publie des séries. Le Worker résout et relaie le MP4 ; le navigateur ne peut
   * pas suivre la 302 seule (le CDN du pool refuse le référent du site).
   */
  const miawActive = server === "metalflix3" || (server === "metalflix2" && subject.type === "series");
  const mf3Stream = useMemo<MoviezStream | null>(() => {
    if (!miawActive || !PLAYER_PROXY) return null;
    const params = new URLSearchParams({
      title: subject.title,
      year: subject.year ? String(subject.year) : "",
      tmdbId: String(subject.id),
      type: subject.type,
    });
    if (subject.type === "series") {
      params.set("season", String(season));
      params.set("episode", String(episode));
    }
    return {
      hls: `${PLAYER_PROXY}/api/stream/metalflix3/media?${params.toString()}`,
      duration: null,
      kind: "file",
    };
  }, [miawActive, subject.id, subject.title, subject.year, subject.type, season, episode]);

  /**
   * MetalFlix - 4 : purstream publie les films en MP4 et les séries en HLS.
   * Le Worker résout l'ID et le CDN refuse le référent de GitHub Pages. Un film
   * passe par le relais MP4 ; une série passe par un cadre isolé, car son HLS
   * ne peut pas être lu depuis l'origine du site.
   */
  const mf4Active = server === "metalflix4";
  const mf4Series = mf4Active && subject.type === "series";
  const mf4Stream = useMemo<MoviezStream | null>(() => {
    if (!mf4Active || mf4Series || !PLAYER_PROXY) return null;
    const params = new URLSearchParams({
      slug: subject.slug ?? "",
      title: subject.title,
      year: subject.year ? String(subject.year) : "",
      tmdbId: String(subject.id),
      type: "movie",
    });
    return {
      hls: `${PLAYER_PROXY}/api/stream/metalflix4/media?${params.toString()}`,
      duration: null,
      kind: "file",
    };
  }, [mf4Active, mf4Series, subject.id, subject.slug, subject.title, subject.year]);

  /** Le Worker rend la playlist HLS ; le cadre la charge sans référent. */
  const mf4SeriesUrl = useMemo(() => {
    if (!mf4Series || !PLAYER_PROXY) return "";
    const params = new URLSearchParams({
      title: subject.title,
      year: subject.year ? String(subject.year) : "",
      tmdbId: String(subject.id),
      type: "series",
      season: String(season),
      episode: String(episode),
    });
    return `${PLAYER_PROXY}/api/stream/metalflix4/media?${params.toString()}`;
  }, [mf4Series, subject.id, subject.title, subject.year, season, episode]);

  /**
   * Le CDN HLS accepte une origine opaque, pas celle de GitHub Pages. Le cadre
   * `sandbox` a donc une origine nulle : il peut lire la playlist et les
   * segments. On retire les sous-titres, que hls.js confond avec un niveau.
   */
  const mf4SeriesDoc = useMemo(() => {
    if (!mf4SeriesUrl || mf4SeriesError) return "";
    // Une reprise ne s'applique qu'à l'épisode demandé, pas à l'épisode suivant.
    const sameEpisode = initial?.season === season && initial?.episode === episode;
    return buildMetalflix4SeriesDoc({
      src: mf4SeriesUrl,
      startSeconds: sameEpisode ? initial?.seconds : 0,
      startRatio: sameEpisode ? initial?.progress : 0,
    });
  }, [mf4SeriesUrl, mf4SeriesError, initial?.season, initial?.seconds, initial?.progress, season, episode]);

  /** Le flux actif : Moviez, la playlist MetalFlix-2, le MP4 miaw ou purstream. */
  const stream = useMemo(
    () =>
      mf4Active
        ? mf4Stream
        : miawActive
          ? mf3Stream
          : server === "metalflix2"
            ? mf2Stream
            : source,
    [server, mf4Active, mf4Stream, miawActive, mf2Stream, mf3Stream, source],
  );
  const [sourceFail, setSourceFail] = useState(false);
  // True when the failure is not an outage: the source holds no file (yet).
  const [noStream, setNoStream] = useState(false);
  // Safari on iOS refuses a sounding autoplay without a gesture: the viewer
  // gets one button to start the film instead of a frozen first frame.
  const [blocked, setBlocked] = useState(false);
  // Mirrors the <video> element for our own control bar.
  /** True until the media is really AT the saved position: recording before
   *  that would overwrite a good position with the start of the file. */
  const pendingSeek = useRef(false);
  /** Set once playback has genuinely caught up with the saved position. */
  const caughtUp = useRef(false);
  /** The second the playback has to reach before a position may be recorded. */
  const resumeTarget = useRef<number | null>(null);
  const [play, setPlay] = useState({
    playing: false,
    current: 0,
    duration: 0,
    buffered: 0,
    muted: false,
    volume: 1,
    stalled: false,
  });
  // The bar fades out while the film runs and comes back on any movement.
  const [awake, setAwake] = useState(true);
  const sleepRef = useRef<number | null>(null);
  const ios = useMemo(isIOS, []);
  /** Name of the television playing this title, null when nothing is cast. */
  const [castDevice, setCastDevice] = useState<string | null>(null);
  /** iPhone/iPad: the cast button opens a small choice (AirPlay or Chromecast). */
  const [, setCastMenu] = useState(false);
  const [castCopied, setCastCopied] = useState(false);
  /** Set when the VLC link went nowhere: VLC is not installed on this iPhone. */
  const [vlcMissing, setVlcMissing] = useState(false);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const playerRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  /** Cadre HLS de MetalFlix - 4 : sert à vérifier l'auteur des messages. */
  const mf4FrameRef = useRef<HTMLIFrameElement>(null);
  /** Dernier épisode purstream déjà compté comme vu. */
  const mf4WatchedRef = useRef("");

  const isSama = subject.source === "animesama" && Boolean(subject.slug);
  const isAnime = subject.anime ?? subject.category === "anime";

  // Keep the callback in a ref: App re-creates it on each render, and a new
  // dependency would re-record the same watch in a loop.
  /** Le serveur courant, lu par les effets du lecteur (sans les relancer). */
  const serverRef = useRef(server);
  serverRef.current = server;
  const watchedRef = useRef(onWatched);
  watchedRef.current = onWatched;
  // `subject` is a fresh object on every App render, so recording keyed off it
  // fed setState → render → record → setState. The signature guard stops that.
  const recordedRef = useRef("");
  const progressRef = useRef(onProgress);
  progressRef.current = onProgress;

  /**
   * A stream that dies mid-film is usually not the title: our relay signs a
   * fresh playlist on every call, and those signatures expire. Asking again and
   * putting the viewer back at the same second repairs it — two attempts per
   * playback, then the error panel takes over.
   */
  const [reviving, setReviving] = useState(false);
  const reviveTries = useRef(0);
  /** The second the new playlist has to restart from. */
  const reviveAt = useRef<number | null>(null);
  const revive = () => {
    if (reviveTries.current >= 2) {
      setReviving(false);
      setSourceFail(true);
      return;
    }
    reviveTries.current += 1;
    const at = videoRef.current?.currentTime ?? 0;
    reviveAt.current = Number.isFinite(at) && at > 5 ? at : null;
    setReviving(true);
    setSource(null);
    setCheckTick((value) => value + 1);
  };

  // Each new episode or version gets its own two attempts.
  useEffect(() => {
    reviveTries.current = 0;
    reviveAt.current = null;
  }, [subject.id, season, episode, lang, server]);

  /**
   * La base VFStream (20 Mo) n'est lue que si le spectateur demande ce serveur,
   * une seule fois par visite, avec un état d'attente lisible.
   *
   * `vf` n'est volontairement pas une dépendance : l'état passe à « loading »
   * dans cet effet, ce qui relancerait le nettoyage et jetterait la réponse (le
   * lecteur resterait sur « Connexion… »). `vfTry` sert de relance explicite.
   */
  useEffect(() => {
    if (server !== "vfstream") return;
    let alive = true;
    setVf({ state: "loading", title: null });
    loadVfIndex()
      .then((index) => {
        if (!alive) return;
        const found = findVfTitle(index, subject.title);
        setVf(found ? { state: "ready", title: found } : { state: "empty", title: null });
        setVfServer(0);
      })
      .catch(() => {
        if (alive) setVf({ state: "error", title: null });
      });
    return () => {
      alive = false;
    };
  }, [server, subject.id, vfTry]);

  // La page film ne propose MetalFlix-2 que si Zagziv tient le film : l'index
  // des titres est monté ici, une fois, sans peser sur l'accueil.
  useEffect(() => {
    setNotice("");
    if (isSama || isAnime) {
      setMf2Support(false);
      return;
    }
    // Zagziv ne publie que des films : MetalFlix-2 reste hors des séries.
    if (subject.type === "series") {
      setMf2Support(false);
      return;
    }
    let alive = true;
    void loadSupports({ id: subject.id, title: subject.title, year: subject.year, poster: subject.poster })
      .then((found) => {
        if (alive) setMf2Support(found);
      })
      .catch(() => {
        if (alive) setMf2Support(false);
      });
    return () => {
      alive = false;
    };
  }, [subject.id, subject.type, isSama, isAnime]);

  /**
   * Le serveur retenu est noté par titre : rouvrir un film (ou le reprendre
   * depuis le rail « En cours ») repart sur le même, et la position enregistrée
   * est relue par ce serveur-là.
   */
  useEffect(() => {
    saveServerChoice({ id: subject.id, type: subject.type, anime: subject.anime }, server);
  }, [server, subject.id, subject.type, subject.anime]);

  /**
   * MetalFlix-2 est un résolveur : chaque lecture refait le chemin fiche →
   * lecteur (le hash est volatil, 30 min au plus). Un échec ne laisse jamais la
   * page muette : on bascule automatiquement sur le serveur suivant.
   */
  useEffect(() => {
    // Les séries de MetalFlix-2 passent par le MP4 miaw, pas par Zagziv.
    if (server !== "metalflix2" || subject.type !== "movie") return;
    let alive = true;
    const film = { id: subject.id, title: subject.title, year: subject.year, poster: subject.poster };
    setMf2({ state: "loading", result: null });
    setMf2Fail(false);
    void resolveFilm(film, { force: mf2Force > 0 })
      .then((result) => {
        if (!alive) return;
        if (result.status === "ok") {
          // Le flux joué (direct ou par le relais) est dérivé de ce résultat au
          // rendu suivant : aucun état intermédiaire à synchroniser ici.
          setMf2({ state: "ready", result });
          setSourceFail(false);
          setNoStream(false);
          return;
        }
        setMf2({ state: "failed", result });
        const key = `${subject.id}:${mf2Force}`;
        if (mf2Fallback.current === key) return;
        mf2Fallback.current = key;
        const next = nextServer("metalflix2", { ...film, type: subject.type, anime: subject.anime });
        setNotice(
          `MetalFlix-2 : ${result.detail || "flux indisponible"} — bascule sur ${providerOf(next).label()}.`,
        );
        setServer(next);
      })
      .catch(() => {
        if (alive) setMf2({ state: "failed", result: null });
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server, subject.id, mf2Force]);

  /**
   * Miaw (MetalFlix - 3) et purstream (MetalFlix - 4) : un échec de lecture ne
   * laisse pas la page muette. Message, puis bascule sur un serveur qui n'a pas
   * encore échoué pour ce titre et cet épisode. Le garde est un ensemble, pas
   * une simple clé : 3 → 4 → 3 ne peut plus boucler.
   */
  const failMiaw = (from: ServerId, detail: string) => {
    const key = (id: ServerId) => `${id}:${subject.id}:${season}:${episode}`;
    if (failedServers.current.has(key(from))) return;
    failedServers.current.add(key(from));

    const film = {
      id: subject.id,
      type: subject.type,
      title: subject.title,
      year: subject.year,
      poster: subject.poster,
      anime: subject.anime,
    };
    const failed = new Set<ServerId>();
    for (const provider of SERVERS) {
      if (failedServers.current.has(key(provider.id()))) failed.add(provider.id());
    }
    const next = fallbackServer(from, film, failed);

    if (!next) {
      if (from === "metalflix4" && subject.type === "series") {
        setMf4SeriesError(detail || "flux HLS indisponible");
      }
      setNotice(`${providerOf(from).label()} : ${detail} — aucun autre serveur ne lit ce titre.`);
      return;
    }

    setNotice(`${providerOf(from).label()} : ${detail} — bascule sur ${providerOf(next).label()}.`);
    setServer(next);
  };

  /** Choix manuel : il redonne sa chance au serveur et efface l'erreur HLS. */
  const chooseServer = (id: ServerId) => {
    if (id === server) return;
    failedServers.current.clear();
    setMf4SeriesError("");
    setNotice("");
    setPop(null);
    setServer(id);
  };

  // Un autre titre ou un autre épisode repart d'une ardoise propre.
  useEffect(() => {
    failedServers.current.clear();
    mf4WatchedRef.current = "";
    setMf4SeriesError("");
  }, [subject.id, season, episode]);

  // Le cadre HLS envoie l'avancement et les erreurs. La position revient au
  // site ; un échec bascule sur MetalFlix - 3, qui lit les séries.
  useEffect(() => {
    if (!mf4Series) return;
    const onMessage = (event: MessageEvent) => {
      // Le cadre sandboxé a une origine opaque. Vérifier l'auteur empêche un
      // autre cadre de la page de forger une position ou une bascule.
      if (event.origin !== "null" || event.source !== mf4FrameRef.current?.contentWindow) return;
      const data = event.data as {
        source?: string;
        type?: string;
        current?: number;
        duration?: number;
        detail?: string;
      } | null;
      if (!data || data.source !== "metalflix4-series") return;
      if (data.type === "time" && Number(data.duration) > 0) {
        const seconds = Math.max(0, Number(data.current) || 0);
        progressRef.current?.({
          season,
          episode,
          ratio: Math.min(1, seconds / Number(data.duration)),
          seconds,
        });
      }
      if (data.type === "ended") {
        const endedKey = `${subject.id}:${season}:${episode}`;
        progressRef.current?.({
          season,
          episode,
          ratio: 1,
          seconds: Number(data.duration) || undefined,
        });
        if (mf4WatchedRef.current !== endedKey) {
          mf4WatchedRef.current = endedKey;
          watchedRef.current?.(subject, season, episode);
        }
      }
      if (data.type === "blocked") {
        setNotice("Lecture bloquée par le navigateur — appuyez sur ▶ dans le lecteur.");
      }
      if (data.type === "stalled") failMiaw("metalflix4", "flux HLS sans réponse");
      if (data.type === "error") failMiaw("metalflix4", data.detail || "flux HLS indisponible");
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [mf4Series, subject.id, season, episode]);

  // Changer de serveur coupe la lecture Moviez : le flux ne continue pas à
  // charger derrière le cadre VFStream. Entre MetalFlix-2 et MetalFlix - 3 sur
  // une série, la source est la même : on garde l'élément et la position.
  useEffect(() => {
    const now = subject.type === "series" && (server === "metalflix2" || server === "metalflix3");
    const was = miawServerRef.current;
    miawServerRef.current = now;
    if (now && was) return;
    if (server === "moviez") return;
    videoRef.current?.pause();
    setSource(null);
    setSourceFail(false);
    setNoStream(false);
  }, [server, subject.type]);

  useEffect(() => {
    const controller = new AbortController();
    setStatus("loading");
    // Anime-Sama has no availability endpoint: the season list is the check.
    if (isSama) {
      fetch(animeSamaInfoUrl(subject.slug ?? ""), { signal: controller.signal })
        .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
        .then((data: { seasons?: { saison: string; versions: string[] }[] }) => {
          const seasons = data.seasons ?? [];
          setAsSeasons(seasons);
          setLang((seasons[0]?.versions?.[0] as MoviezLang) ?? "vostfr");
          setStatus(seasons.length ? "ready" : "unavailable");
        })
        .catch((error: unknown) => {
          if ((error as Error)?.name === "AbortError") return;
          setStatus("error");
        });
      return () => controller.abort();
    }
    checkTitle(subject.id, controller.signal)
      .then((data) => {
        if (!data.available) {
          setStatus("unavailable");
          return;
        }
        setLive({ seasons: data.seasons, languages: data.languages });
        const langs = (data.languages ?? []).filter((l): l is MoviezLang => PLAYABLE.includes(l as MoviezLang));
        // Moviez tags nearly every anime "vf" even when the only cut it serves
        // is the Japanese one with subtitles, so a French label was sitting on
        // Japanese audio. For anime the subtitled version wins when it exists;
        // the switch still offers VF for the titles that really have it.
        const preferred = preferredLang(isAnime);
        // Anime always play the original: the advertised list is what lied.
        setLang(isAnime ? "vo" : langs.includes(preferred) ? preferred : langs[0] ?? preferred);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if ((error as Error)?.name === "AbortError") return;
        setStatus("error");
      });
    return () => controller.abort();
  }, [isSama, subject.id, subject.slug]);

  useEffect(() => {
    setAudioMap(new Map());
    if (isSama) return;
    let alive = true;
    loadAudio(subject.id, subject.type).then((map) => {
      if (alive) setAudioMap(map);
    });
    return () => {
      alive = false;
    };
  }, [isSama, subject.id, subject.type]);

  useEffect(() => {
    setEpisodeIndex(null);
    if (subject.type !== "series" || isSama) return;
    let alive = true;
    loadEpisodes(subject.id)
      .then((index) => {
        if (alive && index.size) setEpisodeIndex(index);
      })
      .catch(() => {
        // No list: the old season/episode counters stay as the fallback.
      });
    return () => {
      alive = false;
    };
  }, [isSama, subject.id, subject.type]);

  // The sheet's text and trailer load in the background: the hero is already
  // worth looking at while they arrive.
  useEffect(() => {
    let alive = true;
    loadDetails({
      id: subject.id,
      title: subject.title,
      series: subject.type === "series",
      skipWiki: isSama,
    }).then((data) => {
      if (alive) setDetails(data);
    });
    // Anime-Sama ids are not TMDB ids: there is no backdrop to read.
    if (isSama) return () => {
      alive = false;
    };
    loadBackdrops([subject.id], subject.type === "series").then((map) => {
      if (alive) setBackdrop(map[String(subject.id)] ?? "");
    });
    return () => {
      alive = false;
    };
  }, [isSama, subject.id, subject.title, subject.type]);

  const playing =
    server === "vfstream"
      ? vf.state === "ready"
      :       server === "metalflix2"
        ? miawActive
          ? // Même règle que MetalFlix - 3 : les métadonnées d'abord.
            Boolean(mf3Stream) && play.duration > 0
          : mf2.state === "ready"
        : server === "metalflix3"
          ? // La vidéo compte comme lancée seulement quand elle a des métadonnées :
            // sinon l'historique enregistre un film avant même le premier octet.
            Boolean(mf3Stream) && play.duration > 0
          : server === "metalflix4"
            ? Boolean(mf4Stream) && play.duration > 0
            : status === "ready";

  
  useEffect(() => {
    if (!playing || stage !== "play") return;
    const signature = `${subject.id}:${season}:${episode}`;
    if (recordedRef.current === signature) return;
    recordedRef.current = signature;
    watchedRef.current?.(subject, season, episode);
  }, [playing, stage, season, episode, subject.id]);

  /**
   * Playback resolution: one relay call per playback, then the video streams
   * from Moviez's CDN. Anime-Sama keeps its own proxied page.
   *
   * Anime are played in `vo` and never in the "versions" the API advertises:
   * on Dragon Ball DAIMA, `vostfr` and `vf` hand back the very same file, and
   * that file is the unsubtitled one — the labels are shifted, and no French
   * audio exists at all. One honest version beats a menu that lies.
   */
  useEffect(() => {
    if (isSama || server !== "moviez" || stage !== "play" || status !== "ready") return;
    const controller = new AbortController();
    const target = {
      id: subject.id,
      type: subject.type,
      season,
      episode,
      signal: controller.signal,
    };
    const wanted: MoviezLang = isAnime ? "vo" : lang;
    setSource(null);
    setSourceFail(false);
    setNoStream(false);
    setBlocked(false);
    resolveStream({ ...target, lang: wanted })
      .then((data) => {
        setReviving(false);
        setSource(data);
      })
      .catch((error: unknown) => {
        if ((error as Error)?.name === "AbortError") return;
        // No file at all is not an outage: asking again returns the same void.
        if (error instanceof NoStreamError) {
          setReviving(false);
          setNoStream(true);
          setSourceFail(true);
          return;
        }
        // A title or two only answers to `vostfr`; retry once before giving up.
        if (isAnime && wanted === "vo") {
          resolveStream({ ...target, lang: "vostfr" })
            .then((data) => {
              setReviving(false);
              setSource(data);
            })
            .catch(() => {
              setReviving(false);
              setSourceFail(true);
            });
          return;
        }
        // A signature that expired between the check and the handshake looks
        // exactly like a dead title: one silent re-ask tells them apart.
        if (reviveTries.current < 1) {
          revive();
          return;
        }
        setReviving(false);
        setSourceFail(true);
      });
    return () => controller.abort();
  }, [isAnime, isSama, server, stage, status, subject.id, subject.type, lang, season, episode, checkTick]);

  // The Cast SDK downloads and initializes while the film loads, so clicking
  // the Cast button opens Chrome's device list straight away. Doing it on the
  // click instead spends the user gesture Chrome requires, and nothing appears.
  useEffect(() => {
    if (ios || isSama || !stream) return;
    void prepareCast();
  }, [ios, isSama, stream]);

  // The picture's real height, for the quality button ("720p").
  useEffect(() => {
    const video = videoRef.current;
    setHeight(0);
    if (!video) return;
    const read = () => setHeight(video.videoHeight || 0);
    video.addEventListener("loadedmetadata", read);
    video.addEventListener("resize", read);
    return () => {
      video.removeEventListener("loadedmetadata", read);
      video.removeEventListener("resize", read);
    };
  }, [stream, stage]);

  const [, setQualityOpen] = useState(false);
  const pickLevel = (index: number) => {
    if (hlsRef.current) hlsRef.current.currentLevel = index;
    setLevel(index);
    setQualityOpen(false);
  };

  useEffect(
    () =>
      onCastChange((device) => {
        setCastDevice(device);
        if (device) videoRef.current?.pause();
      }),
    [],
  );

  /**
   * The URL a television is given: the same playlist, through our Worker. A TV
   * (Chromecast receiver, Apple TV) asks the CDN from its own origin and
   * without our Referer, which the host answers with a refusal or its promo
   * reel; the Worker asks with Moviez's headers and adds open CORS.
   */
  const castUrl = stream
    ? mf4Active || miawActive
      ? stream.hls
      : PLAYER_PROXY
        ? `${PLAYER_PROXY}/hls?u=${encodeURIComponent(stream.hls)}`
        : stream.hls
    : "";

  // AirPlay (Safari): when the picture leaves for an Apple TV, swap the element
  // onto the relayed URL at the same second, for the same reason as above.
  useEffect(() => {
    const video = videoRef.current as
      | (HTMLVideoElement & { webkitCurrentPlaybackTargetIsWireless?: boolean })
      | null;
    if (!video || !castUrl || !PLAYER_PROXY) return;
    const onTarget = () => {
      if (!video.webkitCurrentPlaybackTargetIsWireless) return;
      if (!video.src || video.src === castUrl || video.src.startsWith("blob:")) return;
      const at = video.currentTime;
      video.src = castUrl;
      const resume = () => {
        video.removeEventListener("loadedmetadata", resume);
        try {
          video.currentTime = at;
        } catch {
          // Not seekable yet: the TV starts at the beginning.
        }
        video.play().catch(() => {});
      };
      video.addEventListener("loadedmetadata", resume);
    };
    video.addEventListener("webkitcurrentplaybacktargetiswirelesschanged", onTarget);
    return () => video.removeEventListener("webkitcurrentplaybacktargetiswirelesschanged", onTarget);
  }, [castUrl, stage]);

  /** Safari plays HLS itself; every other browser gets hls.js feeding the same
   *  video element, so the player and its controls are ours on every platform. */
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    let alive = true;
    let stop = () => {};
    // One revive per URL: a second error means the new URL is broken too.
    let dead = false;
    const reviveOnce = () => {
      if (dead) return;
      dead = true;
      // MetalFlix-3 : un MP4 mort ne se répare pas en redemandant la route ;
      // message et bascule, comme MetalFlix-2.
      if (miawActive || mf4Active) {
        failMiaw(serverRef.current, "flux indisponible");
        return;
      }
      // MetalFlix-2 : la playlist ne se régénère pas comme celle de Moviez ; si
      // elle ne passe pas, l'iframe du moteur reprend la main.
      if (serverRef.current === "metalflix2") {
        setMf2Fail(true);
        return;
      }
      revive();
    };

    // Safari (et iOS) lisent le HLS eux-mêmes ; Chromium annonce parfois le
    // contraire, et un `<video>` natif y échoue juste après avoir fait une
    // requête Range inutile : le reste du monde passe par hls.js.
    const nativeHls =
      (ios || /^((?!chrome|android).)*safari/i.test(navigator.userAgent)) &&
      video.canPlayType("application/vnd.apple.mpegurl");

    if (nativeHls) {
      video.src = stream.hls;
      video.play().catch(() => setBlocked(true));
      // Safari's own HLS stack reports an expired signature as a media error.
      video.addEventListener("error", reviveOnce);
      return () => {
        video.removeEventListener("error", reviveOnce);
        video.removeAttribute("src");
        video.load();
      };
    }

    // Source LooStream « fichier » (MP4) : le navigateur la lit seul, hls.js
    // n'a rien à démultiplexer.
    if (stream.kind === "file") {
      const onFileError = () => reviveOnce();
      video.addEventListener("error", onFileError);
      video.src = stream.hls;
      video.play().catch(() => setBlocked(true));
      return () => {
        video.removeEventListener("error", onFileError);
        video.removeAttribute("src");
        video.load();
      };
    }

    import("hls.js")
      .then(({ default: Hls, FetchLoader }) => {
        if (!alive) return;
        if (!Hls.isSupported()) {
          setSourceFail(true);
          return;
        }
        let networkRetries = 0;
        const hls = new Hls({
          maxBufferLength: 40,
          // hls.js defaults to XHR, which ignores fetchSetup below.
          loader: FetchLoader,
          // uqload hotlink-protects its playlists: a foreign Referer earns a
          // promo reel instead of the film, and the browser caches that 302, so
          // every later attempt replays the promo. No referrer and no cache get
          // the real stream every time.
          fetchSetup: (context: { url: string }, init: RequestInit) =>
            new Request(context.url, { ...init, cache: "no-store", referrerPolicy: "no-referrer" }),
        });
        hls.loadSource(stream.hls);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => setBlocked(true)));
        hls.on(Hls.Events.ERROR, (_event, data) => {
          if (!data.fatal) return;
          // A stalled load or a broken frame is recoverable; a hostile playlist
          // is not, and then the embed is the only way left.
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            // One stalled segment deserves a plain retry; a signature that
            // expired answers 403 however often startLoad asks, so the URL is
            // what needs renewing.
            networkRetries += 1;
            if (networkRetries <= 2) {
              hls.startLoad();
              return;
            }
            reviveOnce();
            return;
          }
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }
          if (serverRef.current === "metalflix2") {
            // La playlist ne se lit pas : l'iframe du moteur reprend la main.
            setMf2Fail(true);
            return;
          }
          setSourceFail(true);
        });
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
          const heights = (data.levels ?? []).map((entry: { height?: number }) => entry.height ?? 0);
          setLevels(heights.filter((value: number) => value > 0).length > 1 ? heights : []);
          setLevel(-1);
        });
        stop = () => {
          hlsRef.current = null;
          setLevels([]);
          hls.destroy();
        };
      })
      .catch(() => {
        if (alive) setSourceFail(true);
      });

    return () => {
      alive = false;
      stop();
    };
  }, [stream, stage]);

  /** Seconde de reprise : la position enregistrée, sinon le ratio. */
  const resumeSeconds = useMemo(() => {
    if (initial?.seconds && initial.seconds > 5) return initial.seconds;
    const ratio = initial?.progress ?? 0;
    return ratio > 0.01 && ratio < 0.95 ? null : 0;
  }, [initial?.seconds, initial?.progress]);

  // Resume where the viewer had stopped. La seconde enregistrée est préférée au
  // ratio : un flux HLS annonce sa durée par étapes, et un ratio calculé pendant
  // l'estimation envoyait la reprise trop loin.
  useEffect(() => {
    const video = videoRef.current;
    const ratio = initial?.progress ?? 0;
    const saved = initial?.seconds && initial.seconds > 5 ? initial.seconds : null;
    const resumable = saved !== null ? saved > 5 : ratio > 0.01 && ratio < 0.95;
    if (!video || !stream || !resumable) return;
    pendingSeek.current = true;
    caughtUp.current = false;
    resumeTarget.current = null;
    let applied = false;
    const seek = () => {
      if (applied || !Number.isFinite(video.duration) || video.duration <= 0) return;
      applied = true;
      const target = Math.max(
        0,
        Math.min(video.duration - 5, saved !== null ? saved : ratio * video.duration),
      );
      resumeTarget.current = target;
      video.currentTime = target;
      // Still pending: the seek only counts once the media actually gets there.
    };
    seek();
    const events = ["loadedmetadata", "durationchange", "canplay"];
    events.forEach((type) => video.addEventListener(type, seek));
    return () => events.forEach((type) => video.removeEventListener(type, seek));
  }, [stream, stage, initial?.progress, initial?.seconds]);

  // Back to the same second after a regeneration: the new playlist is a
  // different file pointer, so playback would otherwise restart at 0:00.
  useEffect(() => {
    const video = videoRef.current;
    const target = reviveAt.current;
    if (!video || !stream || target === null) return;
    reviveAt.current = null;
    pendingSeek.current = true;
    let applied = false;
    const seek = () => {
      if (applied || !Number.isFinite(video.duration) || video.duration <= 0) return;
      applied = true;
      video.currentTime = Math.min(target, video.duration - 5);
      video.play().catch(() => setBlocked(true));
    };
    const done = () => {
      pendingSeek.current = false;
      caughtUp.current = true;
    };
    seek();
    ["loadedmetadata", "canplay"].forEach((type) => video.addEventListener(type, seek));
    video.addEventListener("seeked", done);
    // A seek the element never confirms must not silence progress recording.
    const guard = window.setTimeout(done, 8000);
    return () => {
      ["loadedmetadata", "canplay"].forEach((type) => video.removeEventListener(type, seek));
      video.removeEventListener("seeked", done);
      window.clearTimeout(guard);
    };
  }, [stream, stage]);

  // Position now comes from our own video element, which is what fills the
  // "Reprendre votre visionnage" rail.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    let last = 0;
    // Read from the props, not from the seek effect's refs: a first timeupdate
    // can arrive before that effect has run, and a 0.16 s reading overwrote a
    // real position.
    const wanted = resumeSeconds !== null && resumeSeconds !== 0;
    const onTime = () => {
      if (!caughtUp.current && wanted) {
        let target = resumeTarget.current;
        if (target === null && Number.isFinite(video.duration) && video.duration > 0) {
          // The seek effect missed the element (it mounted a tick later): the
          // jump is applied here, where the duration is finally known.
          const from = resumeSeconds ?? 0;
          const ratio = initial?.progress ?? 0;
          target = Math.max(0, Math.min(video.duration - 5, from > 5 ? from : ratio * video.duration));
          resumeTarget.current = target;
          video.currentTime = target;
          return;
        }
        if (target === null || video.currentTime < target - 8) return;
        caughtUp.current = true;
        pendingSeek.current = false;
      }
      if (pendingSeek.current) return;
      const now = Date.now();
      if (now - last < 5000) return;
      if (!video.duration || !Number.isFinite(video.duration)) return;
      last = now;
      // Only a film that really ended counts as finished: a seek into the
      // credits used to report 95 % and silently drop the title from
      // "Reprendre". The last 6 % stays "en cours" until the credits roll.
      const reached = Math.min(1, Math.max(0, video.currentTime / video.duration));
      const ratio = video.ended ? 1 : Math.min(0.94, reached);
      progressRef.current?.({ season, episode, ratio, seconds: video.currentTime });
    };
    video.addEventListener("timeupdate", onTime);
    return () => video.removeEventListener("timeupdate", onTime);
  }, [stream, stage, season, episode, initial?.progress, initial?.seconds, resumeSeconds]);

  // The control bar reads the element, it never owns the truth: play, pause,
  // seeking inside the browser's own menus and AirPlay all show up here.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !stream) return;
    const sync = () =>
      setPlay({
        playing: !video.paused && !video.ended,
        current: video.currentTime,
        duration: Number.isFinite(video.duration) ? video.duration : 0,
        buffered: video.buffered.length ? video.buffered.end(video.buffered.length - 1) : 0,
        muted: video.muted || video.volume === 0,
        volume: video.muted ? 0 : video.volume,
        stalled: false,
      });
    const stall = () => setPlay((state) => ({ ...state, stalled: true }));
    const watched = ["timeupdate", "durationchange", "play", "pause", "ended", "volumechange", "progress"];
    watched.forEach((type) => video.addEventListener(type, sync));
    ["waiting", "seeking"].forEach((type) => video.addEventListener(type, stall));
    ["playing", "canplay", "seeked"].forEach((type) => video.addEventListener(type, sync));
    sync();
    return () => {
      watched.forEach((type) => video.removeEventListener(type, sync));
      ["waiting", "seeking"].forEach((type) => video.removeEventListener(type, stall));
      ["playing", "canplay", "seeked"].forEach((type) => video.removeEventListener(type, sync));
    };
  }, [stream, stage]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (uiOpenRef.current) {
          closeUiRef.current();
          return;
        }
        const active = document.activeElement as HTMLElement | null;
        if (isTv() && active && active !== document.body && active.closest(".mfp")) {
          active.blur();
          return;
        }
        // Intégré à la page : c'est la page qui ferme la vue lecture.
        if (embed) return;
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    const previous = document.body.style.overflow;
    if (!embed) document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose]);

  // A sheet scrolled down to the cast must not hand its scroll position to the
  // player: the stage swap starts at the top.
  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [stage]);

  // Fullscreen applies to our own player box, not to the embed's own button: the
  // frame then gets the whole screen, so a phone held sideways plays sideways
  // instead of keeping a portrait box in the middle of the screen.
  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Safari's own video fullscreen (the iPhone route) reports through its own
  // events, so the icon flips back when the viewer leaves it.
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const enter = () => setFullscreen(true);
    const leave = () => setFullscreen(false);
    video.addEventListener("webkitbeginfullscreen", enter);
    video.addEventListener("webkitendfullscreen", leave);
    return () => {
      video.removeEventListener("webkitbeginfullscreen", enter);
      video.removeEventListener("webkitendfullscreen", leave);
    };
  }, [stream, stage]);

  // iPhone Safari exposes no element fullscreen at all (`fullscreenEnabled` is
  // false there), yet the <video> can still go fullscreen through WebKit. Keying
  // the button off document.fullscreenEnabled alone hid it on every iPhone.
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  useEffect(() => {
    setNativeFullscreen(
      typeof HTMLVideoElement !== "undefined" &&
        typeof (
          HTMLVideoElement.prototype as { webkitEnterFullscreen?: () => void }
        ).webkitEnterFullscreen === "function",
    );
  }, []);

  const canFullscreen =
    typeof document !== "undefined" &&
    (Boolean(document.fullscreenEnabled) || nativeFullscreen);

  const toggleFullscreen = async () => {
    const element = playerRef.current;
    const video = videoRef.current as
      | (HTMLVideoElement & {
          webkitEnterFullscreen?: () => void;
          webkitSupportsFullscreen?: boolean;
        })
      | null;
    if (!element) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (document.fullscreenEnabled) {
        await element.requestFullscreen();
        return;
      }
    } catch {
      // Fall through to the video's own fullscreen below.
    }
    // iPhone: our box cannot go fullscreen, so the film does it itself, in
    // Safari's player, from the exact second it was at.
    if (video?.webkitEnterFullscreen && video.webkitSupportsFullscreen !== false) {
      video.webkitEnterFullscreen();
      setFullscreen(true);
    }
  };

  /** Any movement wakes the bar; it fades again a few seconds later. */
  const wake = () => {
    setAwake(true);
    if (sleepRef.current) window.clearTimeout(sleepRef.current);
    sleepRef.current = window.setTimeout(() => setAwake(false), isTv() ? 4000 : 3000);
  };

  useEffect(
    () => () => {
      if (sleepRef.current) window.clearTimeout(sleepRef.current);
    },
    [],
  );

  /** The play button always toggles, even when the bar had faded out. */
  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => setBlocked(true));
    else video.pause();
    wake();
  };


  const skip = (delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    const end = Number.isFinite(video.duration) ? video.duration - 0.4 : video.currentTime + delta;
    video.currentTime = Math.max(0, Math.min(end, video.currentTime + delta));
    wake();
  };

  /**
   * Télécommande (mode TV seulement) : OK = pause/lecture, gauche/droite =
   * ±10 s, haut/bas = affiche la barre et sélectionne ses boutons, touches
   * média de la télécommande. Dès qu'un bouton de la barre a le focus, les
   * flèches redeviennent de la navigation entre boutons.
   */
  useEffect(() => {
    if (!isTv() || stage !== "play" || !stream || sourceFail) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const active = document.activeElement as HTMLElement | null;
      const inBar = Boolean(active?.closest(".hud-bottom, .hud-top, .popover-menu, .episodes-drawer, .upnext-card, .pause-overlay"));
      const key = event.key;
      const handled = () => {
        event.preventDefault();
        event.stopPropagation();
      };
      if (key === "MediaPlayPause" || key === "MediaPlay" || key === "MediaPause") {
        handled();
        togglePlay();
        return;
      }
      if (key === "MediaFastForward" || key === "MediaTrackNext") {
        handled();
        skip(30);
        return;
      }
      if (key === "MediaRewind" || key === "MediaTrackPrevious") {
        handled();
        skip(-30);
        return;
      }
      const wasHidden = !awake && play.playing;
      wake();
      if (inBar) return;
      // Commandes cachées : OK les fait réapparaître (sans mettre en pause), comme Netflix.
      if (wasHidden && (key === "Enter" || key === " ")) {
        handled();
        return;
      }
      if (key === "ArrowLeft" || key === "ArrowRight") {
        handled();
        skip(key === "ArrowLeft" ? -10 : 10);
      } else if (key === "ArrowUp") {
        // Haut : la barre du haut (serveur, épisodes, fermer), en un seul appui.
        handled();
        (
          document.querySelector<HTMLElement>(".hud-top-actions .glass-pill-btn") ??
          document.querySelector<HTMLElement>(".mfp-play-btn")
        )?.focus({ preventScroll: true });
      } else if (key === "ArrowDown") {
        handled();
        document.querySelector<HTMLElement>(".mfp-play-btn")?.focus({ preventScroll: true });
      } else if (key === "Enter" || key === " ") {
        if (active && active !== document.body && active.tagName !== "VIDEO" && !active.closest(".mf-player__video"))
          return;
        handled();
        togglePlay();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  /**
   * Télé : se déplacer entre les boutons du lecteur garde les commandes
   * affichées ; quand elles s'endorment, la sélection est relâchée pour que la
   * prochaine touche les rappelle au lieu d'agir sur un bouton invisible.
   */
  useEffect(() => {
    if (!isTv()) return;
    const onFocus = (event: FocusEvent) => {
      if ((event.target as HTMLElement | null)?.closest?.(".mfp")) wake();
    };
    document.addEventListener("focusin", onFocus);
    return () => document.removeEventListener("focusin", onFocus);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** La lecture démarre (ou reprend) : les commandes partent d'elles-mêmes après quelques secondes. */
  useEffect(() => {
    if (play.playing) wake();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play.playing]);

  const toggleMute = () => {
    const video = videoRef.current;
    if (!video) return;
    const audible = !video.muted && video.volume > 0;
    // Coming back from zero: unmuting at 0 would still be silent.
    video.muted = audible;
    if (!audible && video.volume === 0) video.volume = 0.6;
    // A cast television plays instead of the local element: the bar has to
    // carry the order to the device, or the button does nothing at all.
    if (isCasting()) setCastMuted(audible);
    wake();
  };

  const setVolume = (value: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = value;
    video.muted = value === 0;
    if (isCasting()) setCastVolume(value);
    wake();
  };

  /**
   * Casting, everywhere.
   *
   * Safari (iPhone, iPad, Mac) exposes AirPlay on the element; Chrome, Edge and
   * Android go through the Remote Playback API, which lists Chromecast and
   * Android TV devices. When neither is available — a browser with no device,
   * or a Firefox — the sheet explains the app route instead of a dead button.
   */
  const startCast = () => {
    const video = videoRef.current as (HTMLVideoElement & {
      webkitShowPlaybackTargetPicker?: () => void;
      remote?: { prompt?: () => Promise<void> };
    }) | null;
    if (!video || !stream) return;

    // Already on a TV: the same button stops it and the film carries on here.
    if (castDevice) {
      const at = video.currentTime;
      stopCasting();
      setCastDevice(null);
      video.currentTime = at;
      video.play().catch(() => setBlocked(true));
      return;
    }

    // Chrome / Edge (computer) and Chrome on Android: Google Cast. The call
    // opens the device list right away, inside this click.
    if (!ios && castReady()) {
      const subtitles =
        subject.type === "series"
          ? `${API_BASE}/vtt/${subject.id}?lang=fr&s=${season}&e=${episode}`
          : `${API_BASE}/vtt/${subject.id}?lang=fr`;
      void castStream(castUrl, {
        title: subject.type === "series" ? `${subject.title} — S${season} É${episode}` : subject.title,
        poster: still || subject.poster || undefined,
        startAt: video.currentTime,
        subtitles: lang === "vostfr" || isAnime ? subtitles : undefined,
      }).then((ok) => {
        if (ok) video.pause();
      });
      return;
    }

    // iPhone / iPad: Apple keeps Google Cast out of every iOS browser, so the
    // button offers both routes — AirPlay here, Chromecast through VLC.
    if (ios) {
      setCastCopied(false);
      setVlcMissing(false);
      setCastMenu(true);
      return;
    }

    // Safari on Mac: the AirPlay list, on the playing element.
    if (typeof video.webkitShowPlaybackTargetPicker === "function") {
      try {
        video.webkitShowPlaybackTargetPicker();
        return;
      } catch {
        // Fall through to the standard API.
      }
    }
    // Any other browser that implements the Remote Playback API.
    video.remote?.prompt?.().catch(() => {});
  };

  /** iOS → AirPlay picker (Apple TV, AirPlay TVs). */
  const openAirPlay = () => {
    setCastMenu(false);
    const video = videoRef.current as (HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void }) | null;
    try {
      video?.webkitShowPlaybackTargetPicker?.();
    } catch {
      // No AirPlay on this device.
    }
  };

  /**
   * iOS → Chromecast. No iOS browser can talk to a Chromecast, but VLC can:
   * it opens the relayed stream and its cast button sends it to the TV.
   */
  const vlcLink = castUrl
    ? `vlc-x-callback://x-callback-url/stream?url=${encodeURIComponent(castUrl)}&x-success=${encodeURIComponent(
        typeof window !== "undefined" ? window.location.href : "",
      )}`
    : "";

  /**
   * Safari cannot tell whether an app is installed: it just tries the link.
   * If VLC opens, the page goes to the background within a moment; if the
   * page is still on screen after that, VLC is missing and we say so (Safari
   * has then shown its own "adresse non valide" notice).
   */
  const openInVlc = () => {
    videoRef.current?.pause();
    let left = false;
    const onHide = () => {
      if (document.hidden) left = true;
    };
    document.addEventListener("visibilitychange", onHide);
    window.setTimeout(() => {
      document.removeEventListener("visibilitychange", onHide);
      if (left) {
        setCastMenu(false);
        return;
      }
      setVlcMissing(true);
    }, 1800);
    window.location.href = vlcLink;
  };

  const copyStream = async () => {
    try {
      await navigator.clipboard.writeText(castUrl);
      setCastCopied(true);
    } catch {
      window.prompt("Lien du flux à coller dans une app de cast :", castUrl);
    }
  };

  // The player page lives on the proxy origin and reports its position through
  // postMessage (see proxy/worker.js): a cross-origin frame has no other way to
  // tell the viewer's position back to us.
  useEffect(() => {
    if (!PLAYER_PROXY) return;
    let origin = "";
    try {
      origin = new URL(PLAYER_PROXY).origin;
    } catch {
      return;
    }
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      const data = event.data as { source?: string; type?: string; path?: string; ratio?: number } | null;
      if (!data || data.source !== "metalflix-player" || data.type !== "progress") return;
      if (typeof data.ratio !== "number" || !Number.isFinite(data.ratio)) return;
      const match = /^\/p\/(?:serie\/(\d+)\/(\d+)\/(\d+)|(\d+))/.exec(data.path ?? "");
      if (!match) return;
      const id = Number(match[4] ?? match[1]);
      if (id !== subject.id) return;
      progressRef.current?.({
        season: match[2] ? Number(match[2]) : 1,
        episode: match[3] ? Number(match[3]) : 1,
        ratio: Math.min(1, Math.max(0, data.ratio)),
      });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [subject.id]);

  const languages = useMemo(() => {
    if (isSama) {
      const versions = asSeasons[season - 1]?.versions ?? asSeasons[0]?.versions ?? [];
      return (versions.length ? versions : ["vostfr"]) as MoviezLang[];
    }
    // Anime only have the Japanese cut, whatever the API claims.
    if (isAnime) return ["vo"] as MoviezLang[];
    const list = (live.languages ?? subject.languages ?? []).filter((l): l is MoviezLang =>
      PLAYABLE.includes(l as MoviezLang),
    );
    return list.length ? list : ([preferredLang(isAnime)] as MoviezLang[]);
  }, [asSeasons, isAnime, isSama, live.languages, season, subject.languages]);

  /**
   * The language as the file really is. Moviez labels most files "VF"; the
   * audio it detected in the file decides here, so an English-only file reads
   * « VO (anglais) » instead of a French label that lies.
   */
  const audio = audioMap.get(subject.type === "series" ? `${season}:${episode}` : "0:0") ?? null;
  const langLabel = (value: string): string => {
    const base = LANG_LABEL[value] ?? value.toUpperCase();
    // miaw et purstream sont toujours VF : l'audio détecté par Moviez ne les décrit pas.
    if (miawActive || mf4Active || !audio || isAnime) return base;
    const french = audio.includes("fr");
    const others = audio.filter((code) => code !== "fr");
    if ((value === "vf" || value === "multi") && !french) {
      return others.length ? `VO (${others.map(languageName).join(", ")})` : "VO";
    }
    if (value === "multi" && french && !others.length) return "VF";
    return base;
  };
  const languageOptions = (() => {
    // miaw et purstream ne publient qu'une version (VF) : pas de sélecteur qui mente.
    if (miawActive || mf4Active) return [];
    const seen = new Set<string>();
    const ordered = [lang, ...languages.filter((value) => value !== lang)];
    const options = ordered
      .map((value) => ({ value, label: langLabel(value) }))
      .filter((option) => (seen.has(option.label) ? false : (seen.add(option.label), true)));
    return options.sort((a, b) => languages.indexOf(a.value as MoviezLang) - languages.indexOf(b.value as MoviezLang));
  })();

  // miaw et purstream sont toujours en VF ; le sélecteur de langue est masqué.
  // Le contrôle Moviez peut annoncer une autre version : on la remet à VF.
  useEffect(() => {
    if ((miawActive || mf4Active) && lang !== "vf") setLang("vf");
  }, [miawActive, mf4Active, lang]);

  const seasonCount = isSama ? asSeasons.length || 1 : live.seasons ?? subject.seasons ?? 1;
  const seasons = Math.max(1, Math.min(seasonCount || 1, 60));

  /**
   * Seasons and episodes that really exist. With Moviez's list, an episode
   * that has not aired (no file yet) is simply absent; episodes are filtered
   * to the chosen version when that version has any in the season.
   */
  const seasonList = useMemo(() => {
    if (episodeIndex?.size) return [...episodeIndex.keys()].sort((a, b) => a - b);
    return Array.from({ length: seasons }, (_, i) => i + 1);
  }, [episodeIndex, seasons]);

  const episodesOf = (target: number): number[] => {
    const bySeason = episodeIndex?.get(target);
    if (!bySeason) return episodeIndex?.size ? [] : Array.from({ length: 30 }, (_, i) => i + 1);
    const wanted = lang === "vo" ? ["vo", "vostfr"] : [lang];
    const all = [...bySeason.keys()].sort((a, b) => a - b);
    const inLang = all.filter((value) => {
      const versions = bySeason.get(value);
      return !versions?.size || wanted.some((version) => versions.has(version));
    });
    return inLang.length ? inLang : all;
  };
  const episodeList = episodesOf(season);

  /** The episode after this one: next in the season, else the next season's first. */
  const nextEpisode = useMemo(() => {
    if (subject.type !== "series") return null;
    const later = episodeList.find((value) => value > episode);
    if (later) return { season, episode: later };
    const nextSeason = seasonList.find((value) => value > season);
    if (!nextSeason) return episodeIndex?.size ? null : { season, episode: episode + 1 };
    const first = episodesOf(nextSeason)[0];
    return first ? { season: nextSeason, episode: first } : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episode, episodeIndex, episodeList.join(","), lang, season, seasonList, subject.type]);

  // Keep the choice on something that exists once the real list is known (or
  // after a language switch): a resumed S2E5 stays, a phantom E24 does not.
  useEffect(() => {
    if (!episodeIndex?.size || subject.type !== "series") return;
    if (!seasonList.includes(season)) {
      setSeason(seasonList[0]);
      return;
    }
    if (episodeList.length && !episodeList.includes(episode)) setEpisode(episodeList[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [episodeIndex, season, episode, lang]);

  const goNext = () => {
    if (!nextEpisode) return;
    setSeason(nextEpisode.season);
    setEpisode(nextEpisode.episode);
  };
  const currentSeason = asSeasons[season - 1];
  const src = isSama
    ? animeSamaPlayerUrl({
        slug: subject.slug ?? "",
        saison: currentSeason?.saison ?? "saison1",
        version: lang,
        episode,
      })
    : playerUrl({ id: subject.id, type: subject.type, lang, season, episode });

  /** L'embed VFStream retenu, monté dans notre cadre (jamais leur page). */
  const vfSrc = server === "vfstream" && vf.state === "ready" ? vf.title?.servers[vfServer]?.url ?? "" : "";

  const kind = subject.category === "anime" ? "Anime" : subject.type === "series" ? "Série" : "Film";
  const trailer = details?.trailer ?? "";
  // No trailer playing behind the sheet any more (YouTube slipped its ads in
  // there): the backdrop drifts instead, and the trailer opens on demand.
  const trailerSrc = trailer
    ? `https://www.youtube-nocookie.com/embed/${trailer}?autoplay=1&modestbranding=1&rel=0&playsinline=1&iv_load_policy=3`
    : "";
  const still = backdrop || (subject.poster ? subject.poster.replace("/w500/", "/original/") : "");

  // The player page lives on metered hosting: when its daily allowance is
  // spent, the platform answers with an English 429 page and there is nothing
  // inside the frame to read. One cheap call to the proxy's health route tells
  // us first, so the viewer gets a French explanation instead of that page.
  useEffect(() => {
    // Only Anime-Sama still plays through the proxy; Moviez pages play on their
    // own origin, so there is no allowance to run out of.
    if (!PLAYER_PROXY || !isSama) {
      setReachable(null);
      return;
    }
    let alive = true;
    setReachable(null);
    fetch(`${PLAYER_PROXY}/health`, { cache: "no-store" })
      .then((res) => {
        if (alive) setReachable(res.ok);
      })
      .catch(() => {
        if (alive) setReachable(false);
      });
    return () => {
      alive = false;
    };
  }, [src, checkTick, isSama]);

  const genreNames = (subject.genres ?? []).slice(0, 3).map((key) => GENRE_LABEL[key]);

  const sheet = (
    <div className="mf-detail">
      <div className="mf-detail__hero">
        {still ? <img className="mf-detail__still" src={still} alt="" decoding="async" /> : null}
        <div className="mf-detail__shade" aria-hidden="true" />

        <button type="button" className="mf-detail__close" onClick={onClose} aria-label="Fermer">
          <X size={18} />
        </button>

        <div className="mf-detail__headline">
          <div className="mf-detail__tags">
            <span className="mf-detail__tag mf-detail__tag--kind">{kind}</span>
            {subject.year ? <span className="mf-detail__tag">{subject.year}</span> : null}
            {details?.runtime ? <span className="mf-detail__tag">{details.runtime}</span> : null}
            {genreNames.map((name) => (
              <span key={name} className="mf-detail__genre">
                {name}
              </span>
            ))}
          </div>
          <h2 className="mf-detail__title">{subject.title}</h2>
          <div className="mf-detail__actions">
            <button
              type="button"
              className="mf-btn mf-btn--primary mf-detail__play"
              onClick={() => setStage("play")}
            >
              <Play size={19} strokeWidth={2.4} />
              {initial ? "Reprendre" : "Lecture"}
            </button>
            {trailerSrc ? (
              <button type="button" className="mf-btn mf-detail__ghost" onClick={() => setTrailerOpen(true)}>
                <Film size={17} /> Bande-annonce
              </button>
            ) : null}
            {onToggleWatch ? (
              <button
                type="button"
                className={`mf-detail__round${wanted ? " is-on" : ""}`}
                aria-pressed={wanted}
                onClick={() => onToggleWatch(subject)}
                title={wanted ? "Retirer de ma liste" : "Ajouter à ma liste"}
                aria-label={wanted ? "Retirer de ma liste" : "Ajouter à ma liste"}
              >
                {wanted ? <BookmarkCheck size={18} /> : <Bookmark size={18} />}
              </button>
            ) : null}
            {onToggleDone ? (
              <button
                type="button"
                className={`mf-detail__round${done ? " is-on" : ""}`}
                aria-pressed={done}
                onClick={onToggleDone}
                title={done ? "Marquer comme non vu" : "Marquer comme vu"}
                aria-label={done ? "Marquer comme non vu" : "Marquer comme vu"}
              >
                <Check size={18} />
              </button>
            ) : null}
          </div>
        </div>
      </div>

      <div className="mf-detail__body">
        <div className="mf-detail__main">
          <section>
            <h3 className="mf-detail__h3">Synopsis</h3>
            {details ? (
              details.plot ? (
                <p className="mf-detail__plot">{details.plot}</p>
              ) : (
                <p className="mf-detail__plot mf-detail__plot--empty">
                  Aucun synopsis publié pour ce titre. Il reste disponible dans le lecteur.
                </p>
              )
            ) : (
              <div className="mf-skeleton" aria-hidden="true">
                <span />
                <span />
                <span />
              </div>
            )}
          </section>

          {details?.credits.length ? (
            <section className="mf-detail__cast">
              <h3 className="mf-detail__h3">Casting</h3>
              <ul className="mf-castrow">
                {details.credits.map((credit) => (
                  <li key={`${credit.name}:${credit.role}`} className="mf-person">
                    <span className="mf-person__face">
                      {credit.photo ? (
                        <img src={credit.photo} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" />
                      ) : (
                        <span aria-hidden="true">{initials(credit.name)}</span>
                      )}
                    </span>
                    <strong className="mf-person__name">{credit.name}</strong>
                    {credit.role ? <span className="mf-person__role">{credit.role}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>

        <aside className="mf-detail__side">
          <dl>
            {details?.director ? (
              <div>
                <dt>Réalisation</dt>
                <dd>{details.director}</dd>
              </div>
            ) : null}
            {subject.genres?.length ? (
              <div>
                <dt>Genres</dt>
                <dd>{subject.genres.map((key) => GENRE_LABEL[key]).join(", ")}</dd>
              </div>
            ) : null}
            {subject.year ? (
              <div>
                <dt>Année</dt>
                <dd>{subject.year}</dd>
              </div>
            ) : null}
            {details?.runtime ? (
              <div>
                <dt>Durée</dt>
                <dd>{details.runtime}</dd>
              </div>
            ) : null}
            <div>
              <dt>Source</dt>
              <dd>{isSama ? "Anime-Sama" : "Moviez"}</dd>
            </div>
          </dl>
        </aside>
      </div>

      {trailerOpen && trailerSrc ? (
        <div className="mf-trailer" role="dialog" aria-label={`Bande-annonce de ${subject.title}`}>
          <button type="button" className="mf-trailer__backdrop" aria-label="Fermer" onClick={() => setTrailerOpen(false)} />
          <div className="mf-trailer__box">
            <button
              type="button"
              className="mf-trailer__close"
              onClick={() => setTrailerOpen(false)}
              aria-label="Fermer la bande-annonce"
            >
              <X size={18} />
            </button>
            <iframe
              src={trailerSrc}
              title={`Bande-annonce de ${subject.title}`}
              allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
        </div>
      ) : null}
    </div>
  );

  /* ================================================================
     HABILLAGE « player.html » (maquette) — branché sur le vrai lecteur
     ================================================================ */
  type Pop = "subs" | "quality" | "cast" | "source" | "lang" | null;
  const [pop, setPop] = useState<Pop>(null);
  const [drawer, setDrawer] = useState(false);
  // Télé : commandes endormies = sélection relâchée (la prochaine touche les rappelle).
  useEffect(() => {
    if (!isTv() || awake || !play.playing || pop || drawer) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active.closest(".mfp .hud-top, .mfp .hud-bottom")) active.blur();
  }, [awake, play.playing, pop, drawer]);
  const [drawerSeason, setDrawerSeason] = useState(season);
  useEffect(() => {
    if (drawer) setDrawerSeason(season);
  }, [drawer, season]);
  const [remaining, setRemaining] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [sub, setSub] = useState<"off" | "fr" | "en">(isAnime ? "fr" : "off");
  // VOSTFR et animés : les sous-titres français s'allument d'eux-mêmes.
  useEffect(() => {
    if (lang === "vostfr" || isAnime) setSub((value) => (value === "off" ? "fr" : value));
  }, [lang, isAnime]);
  const [cue, setCue] = useState("");
  const [toast, setToast] = useState("");
  const toastTimer = useRef<number | null>(null);
  const say = (message: string) => {
    setToast(message);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2200);
  };
  useEffect(() => {
    if (notice) say(notice);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notice]);
  const [flash, setFlash] = useState<{ kind: "play" | "pause" | "back" | "fwd"; n: number } | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const timelineRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackRef = useRef<HTMLTrackElement>(null);
  const clickTimer = useRef<number | null>(null);

  uiOpenRef.current = Boolean(pop || drawer);
  closeUiRef.current = () => {
    setPop(null);
    setDrawer(false);
  };

  const ownVideo = Boolean(stream && !sourceFail);
  const frameMode =
    (status === "ready" && reachable !== false && isSama) ||
    Boolean(vfSrc) ||
    Boolean(mf3Stream) ||
    Boolean(mf4Stream) ||
    Boolean(mf4SeriesDoc) ||
    (server === "metalflix2" && mf2.state === "ready" && Boolean(mf2.result) && !stream);

  const qualityLabel = level >= 0 && levels[level] ? `${levels[level]}p` : height ? `${height}p` : "Auto";
  const fmt = (sec: number) => {
    const s = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  };

  const pct = play.duration ? Math.min(100, Math.max(0, (play.current / play.duration) * 100)) : 0;
  const bufPct = play.duration ? Math.min(100, (play.buffered / play.duration) * 100) : 0;
  const remainingSec = play.duration > 0 ? play.duration - play.current : Infinity;

  // Carte « Épisode suivant / Fin du film » sur les 16 dernières secondes.
  const [upDismissed, setUpDismissed] = useState(false);
  const [upCount, setUpCount] = useState(10);
  useEffect(() => setUpDismissed(false), [season, episode, server]);
  const upVisible = ownVideo && play.duration > 30 && remainingSec <= 16 && !upDismissed && !castDevice;
  const upNextKey = nextEpisode ? `${nextEpisode.season}:${nextEpisode.episode}` : "";
  useEffect(() => {
    setUpCount(10);
    if (!upVisible || !upNextKey) return;
    const timer = window.setInterval(() => setUpCount((value) => value - 1), 1000);
    return () => window.clearInterval(timer);
  }, [upVisible, upNextKey]);
  useEffect(() => {
    if (upVisible && nextEpisode && upCount <= 0) goNext();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [upCount]);
  const nextIsSeason = Boolean(nextEpisode && nextEpisode.season !== season);

  // Vitesse de lecture.
  useEffect(() => {
    const video = videoRef.current;
    if (video) video.playbackRate = speed;
  }, [speed, stream, play.duration, stage]);

  // Sous-titres : la piste WebVTT de Moviez, dessinée dans le style de la maquette.
  const subSrc =
    sub === "off" || isSama
      ? ""
      : subject.type === "series"
        ? `${API_BASE}/vtt/${subject.id}?lang=${sub}&s=${season}&e=${episode}`
        : `${API_BASE}/vtt/${subject.id}?lang=${sub}`;
  useEffect(() => {
    setCue("");
    const track = trackRef.current?.track;
    if (!track) return;
    track.mode = "hidden";
    const onCue = () => {
      const cues = track.activeCues;
      const lines: string[] = [];
      if (cues) {
        for (let index = 0; index < cues.length; index += 1) {
          const text = (cues[index] as VTTCue).text ?? "";
          if (text) lines.push(text.replace(/<[^>]+>/g, ""));
        }
      }
      setCue(lines.join("\n"));
    };
    track.addEventListener("cuechange", onCue);
    return () => track.removeEventListener("cuechange", onCue);
  }, [subSrc, stream]);

  // Fond animé de la maquette, seulement tant que l'image n'est pas là.
  const ambient = !ownVideo || (!play.playing && play.current < 0.5);
  useEffect(() => {
    if (!ambient || stage !== "play" || isTv()) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const orbs = Array.from({ length: 18 }, (_, i) => ({
      x: (i * 0.17) % 1,
      y: (i * 0.29) % 1,
      r: 70 + (i % 5) * 45,
      vx: (i % 2 ? 1 : -1) * 0.00018 * (1 + (i % 3) * 0.4),
      vy: (i % 3 ? -1 : 1) * 0.00014,
      hue: i % 4 === 0 ? "229, 9, 20" : i % 3 === 0 ? "56, 189, 248" : "255, 255, 255",
      alpha: i % 4 === 0 ? 0.12 : 0.055,
    }));
    let frame = 0;
    const loop = () => {
      if (canvas.width !== canvas.clientWidth || canvas.height !== canvas.clientHeight) {
        canvas.width = canvas.clientWidth || 1280;
        canvas.height = canvas.clientHeight || 720;
      }
      const cw = canvas.width;
      const ch = canvas.height;
      ctx.clearRect(0, 0, cw, ch);
      for (const orb of orbs) {
        orb.x = (orb.x + orb.vx + 1) % 1;
        orb.y = (orb.y + orb.vy + 1) % 1;
        const gx = orb.x * cw;
        const gy = orb.y * ch;
        const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, orb.r * 1.9);
        grad.addColorStop(0, `rgba(${orb.hue}, ${orb.alpha})`);
        grad.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = grad;
        ctx.fillRect(gx - orb.r * 2, gy - orb.r * 2, orb.r * 4, orb.r * 4);
      }
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [ambient, stage]);

  // Télé : un menu ouvert reçoit la sélection (option active), et la rend au
  // bouton qui l'a ouvert quand il se ferme.
  const popOpener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!isTv()) return;
    if (pop || drawer) {
      if (!popOpener.current) popOpener.current = document.activeElement as HTMLElement | null;
      const timer = window.setTimeout(() => {
        const box = drawer ? ".episodes-drawer" : ".popover-menu.open";
        (
          document.querySelector<HTMLElement>(`${box} .selected, ${box} .current`) ??
          document.querySelector<HTMLElement>(`${box} button:not([disabled])`)
        )?.focus({ preventScroll: true });
      }, 60);
      return () => window.clearTimeout(timer);
    }
    const opener = popOpener.current;
    popOpener.current = null;
    if (opener?.isConnected) opener.focus({ preventScroll: true });
  }, [pop, drawer]);

  // Un clic hors d'un menu le referme.
  useEffect(() => {
    if (!pop) return;
    const onDown = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest(".popover-wrap")) setPop(null);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [pop]);

  const toggleFx = () => {
    const video = videoRef.current;
    if (!video) return;
    const willPlay = video.paused;
    togglePlay();
    setFlash({ kind: willPlay ? "play" : "pause", n: Date.now() });
  };
  const seekFx = (delta: number) => {
    skip(delta);
    setFlash({ kind: delta < 0 ? "back" : "fwd", n: Date.now() });
  };
  const seekToRatio = (ratio: number) => {
    const video = videoRef.current;
    if (!video || !play.duration) return;
    video.currentTime = Math.max(0, Math.min(play.duration - 0.4, ratio * play.duration));
    wake();
  };
  const ratioAt = (clientX: number) => {
    const rect = timelineRef.current?.getBoundingClientRect();
    if (!rect || !rect.width) return 0;
    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  };
  const nudgeVolume = (delta: number) => {
    const next = Math.max(0, Math.min(1, (play.muted ? 0 : play.volume) + delta));
    setVolume(next);
    say(`Volume : ${Math.round(next * 100)}%`);
  };

  // Raccourcis clavier de la maquette (PC). La télécommande a les siens (plus haut).
  useEffect(() => {
    if (isTv() || stage !== "play" || !ownVideo) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const k = event.key.toLowerCase();
      if (k === " " || k === "k") {
        event.preventDefault();
        toggleFx();
      } else if (event.key === "ArrowLeft" || k === "j") {
        event.preventDefault();
        seekFx(-10);
      } else if (event.key === "ArrowRight" || k === "l") {
        event.preventDefault();
        seekFx(10);
      } else if (k === "m") {
        toggleMute();
        say(play.muted ? `Volume : ${Math.round(play.volume * 100)}%` : "Son coupé");
      } else if (k === "f") {
        if (canFullscreen) void toggleFullscreen();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        nudgeVolume(0.1);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        nudgeVolume(-0.1);
      }
      wake();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  const onStageClick = (event: ReactMouseEvent) => {
    if (pop || drawer) {
      setPop(null);
      setDrawer(false);
      return;
    }
    // Sur téléphone, un appui sur l'image endormie ramène d'abord les commandes.
    if (!awake && play.playing) {
      wake();
      return;
    }
    if (event.detail === 1) {
      if (clickTimer.current) window.clearTimeout(clickTimer.current);
      clickTimer.current = window.setTimeout(toggleFx, 180);
    }
  };
  const onStageDouble = (delta: number) => {
    if (clickTimer.current) window.clearTimeout(clickTimer.current);
    seekFx(delta);
  };

  const video = videoRef.current as
    | (HTMLVideoElement & { webkitShowPlaybackTargetPicker?: () => void; remote?: { prompt?: () => Promise<void> } })
    | null;
  const canGoogleCast = !ios && castReady();
  const canAirPlay = ios || typeof video?.webkitShowPlaybackTargetPicker === "function";
  const canRemote = !canGoogleCast && !canAirPlay && Boolean(video?.remote?.prompt);

  const serverOptions =
    !isSama && !isAnime
      ? SERVERS.filter(
          (provider) =>
            provider.enabled() &&
            provider.supports({ ...subject, type: subject.type }) &&
            (provider.id() !== "metalflix2" || mf2Support || server === "metalflix2"),
        )
      : [];

  const serverChoices = serverOptions;
  const serverMenuSize = serverChoices.length;
  /** Serveur suivant de la liste, proposé quand celui-ci n'a rien. */
  const otherServer: ServerId =
    serverChoices.length > 1
      ? nextServer(server, { id: subject.id, title: subject.title, year: subject.year, type: subject.type, anime: subject.anime })
      : server;

  /** État du serveur actif, pour la page (point vert / orange / gris sous le cadre). */
  const failed =
    sourceFail ||
    (server === "moviez" && (status === "unavailable" || status === "error" || reachable === false)) ||
    (server === "metalflix2" && mf2.state === "failed");
  const activeStatus: PlayerServerEntry["status"] = failed
    ? "offline"
    : (ownVideo && (play.duration > 0 || play.playing)) || frameMode
      ? "online"
      : "checking";
  const serversKey = [
    server,
    activeStatus,
    lang,
    serverChoices.map((provider) => provider.id()).join(","),
    frameMode ? languageOptions.map((option) => option.value).join(",") : "",
  ].join("|");
  useEffect(() => {
    if (!embed || !onServers) return;
    // Tous les serveurs sont montrés ; ceux qui ne lisent pas ce titre sont grisés.
    const usable = new Set([server, ...serverChoices.map((provider) => provider.id())]);
    const list = SERVERS.filter((provider) => provider.enabled());
    onServers({
      servers: list.map((provider) => {
        const disabled = !usable.has(provider.id());
        const filmOnly = provider.id() === "metalflix2" && subject.type === "series";
        const tag = filmOnly
          ? "Film uniquement"
          : disabled
            ? "Films uniquement"
            : provider.id() === "moviez"
              ? subject.type === "series" ? "Séries & films" : "VF / VOSTFR"
              : provider.id() === "metalflix4"
                ? "Séries & Films"
                : subject.type === "series" ? "Séries & films" : "Films";
        return {
          id: provider.id(),
          label: provider.label(),
          tag,
          active: provider.id() === server,
          status: provider.id() === server ? activeStatus : "idle",
          disabled,
        };
      }),
      languages: frameMode && languageOptions.length > 1 ? languageOptions : [],
      lang,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [serversKey, embed]);

  useEffect(() => {
    if (!controlRef) return;
    controlRef.current = {
      setServer: (id) => chooseServer(id as ServerId),
      setLang: (value) => setLang(value as MoviezLang),
    };
    return () => {
      controlRef.current = null;
    };
  });

  const hudHidden = ownVideo && !awake && play.playing && !pop && !drawer && !upVisible;
  const pauseVisible =
    ownVideo && !play.playing && !castDevice && !upVisible && !pop && !drawer && (play.current > 0.5 || blocked);
  const introVisible =
    ownVideo && subject.type === "series" && play.duration > 600 && play.current >= 8 && play.current <= 80;

  const ICON_PLAY = (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor">
      <polygon points="6 3 20 12 6 21 6 3" />
    </svg>
  );
  const ICON_PAUSE = (
    <svg width="21" height="21" viewBox="0 0 24 24" fill="currentColor">
      <rect x="6" y="4" width="4" height="16" rx="1" />
      <rect x="14" y="4" width="4" height="16" rx="1" />
    </svg>
  );
  const volumeLevel = play.muted ? 0 : Math.round(play.volume * 100);
  const castIcon = (size: number) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 8V6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-6" />
      <path d="M2 12a9 9 0 0 1 8 8" />
      <path d="M2 16a5 5 0 0 1 4 4" />
      <line x1="2" y1="20" x2="2.01" y2="20" />
    </svg>
  );

  const stateBox = (children: ReactNode) => <div className="mfp-state">{children}</div>;
  const pill = (label: string, onClick: () => void, crimson = false) => (
    <button type="button" className={`glass-pill-btn${crimson ? " crimson" : ""}`} onClick={onClick}>
      {label}
    </button>
  );

  const player = (
    <div className="mfp" onPointerMove={wake} onTouchStart={wake}>
      <div
        ref={playerRef}
        className={`player-shell${play.playing ? " playing" : " paused"}${hudHidden ? " hud-hidden idle-cursor" : ""}`}
      >
        {ambient ? (
          <>
            {still ? <img className="video-backdrop-layer" src={still} alt="" /> : null}
            <canvas ref={canvasRef} className="cinema-canvas" />
            <div className="film-grain" />
          </>
        ) : null}

        {/* La vraie vidéo (Moviez / MetalFlix-2 en HLS). */}
        {ownVideo ? (
          <video
            ref={videoRef}
            className="mfp-video"
            poster={still || undefined}
            playsInline
            autoPlay
            preload="metadata"
            crossOrigin="anonymous"
            x-webkit-airplay="allow"
            title={`Lecteur ${subject.title}`}
            onPlay={() => setBlocked(false)}
          >
            {subSrc ? (
              <track
                key={subSrc}
                ref={trackRef}
                kind="subtitles"
                src={subSrc}
                srcLang={sub}
                label={sub === "fr" ? "Français" : "Anglais"}
                default
                onError={() => say("Sous-titres indisponibles pour ce titre")}
              />
            ) : null}
          </video>
        ) : null}
        <div className="cinema-vignette" />

        {ownVideo ? (
          <div className="stage-hit-area" onClick={onStageClick}>
            <div onDoubleClick={() => onStageDouble(-10)} />
            <div onDoubleClick={() => onStageDouble(10)} />
          </div>
        ) : null}

        {/* Lecteurs extérieurs (Anime-Sama, VFStream, MetalFlix-2 embed). */}
        {status === "ready" && reachable !== false && isSama ? (
          <iframe
            key={src}
            ref={frameRef}
            className="mfp-frame"
            src={src}
            title={`Lecteur ${subject.title}`}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads allow-presentation allow-orientation-lock"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture; remote-playback"
            allowFullScreen
            referrerPolicy="no-referrer"
          />
        ) : null}
        {server === "vfstream" && vfSrc ? (
          <iframe
            key={vfSrc}
            ref={frameRef}
            className="mfp-frame"
            src={vfSrc}
            title={`Lecteur VFStream — ${subject.title}`}
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        ) : null}
        {server === "metalflix2" && mf2.state === "ready" && mf2.result && !stream ? (
          <iframe
            key={mf2.result.embed_url}
            ref={frameRef}
            className="mfp-frame"
            src={mf2.result.embed_url}
            title={`Lecteur MetalFlix-2 — ${subject.title}`}
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="origin"
            onError={() => {
              if (mf2Reloads.current >= 1) {
                setMf2({ state: "failed", result: mf2.result });
                return;
              }
              mf2Reloads.current += 1;
              setMf2Force((value) => value + 1);
            }}
          />
        ) : null}
        {mf4SeriesDoc ? (
          <iframe
            key={mf4SeriesUrl}
            ref={mf4FrameRef}
            className="mfp-frame"
            srcDoc={mf4SeriesDoc}
            title={`Lecteur MetalFlix - 4 — ${subject.title} S${season} E${episode}`}
            sandbox="allow-scripts"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
            referrerPolicy="no-referrer"
          />
        ) : null}

        {/* États : chargement, indisponible, erreurs — mêmes actions qu'avant. */}
        {status === "loading" && !frameMode
          ? stateBox(
              <>
                <div className="mfp-spin" aria-hidden="true" />
                <p>Vérification de la disponibilité…</p>
              </>,
            )
          : null}
        {server === "moviez" && status === "unavailable"
          ? stateBox(
              <>
                <h3>Titre indisponible</h3>
                <p>Ce titre n&apos;est pas encore disponible sur le lecteur MetalFlix.</p>
                {otherServer !== server ? (
                  <div className="mfp-state-actions">{pill("Essayer un autre serveur", () => chooseServer(otherServer))}</div>
                ) : null}
              </>,
            )
          : null}
        {server === "moviez" && status === "error"
          ? stateBox(
              <>
                <h3>Lecteur injoignable</h3>
                <p>Le lecteur n&apos;a pas répondu. Réessayez dans un instant.</p>
                {otherServer !== server ? (
                  <div className="mfp-state-actions">{pill("Essayer un autre serveur", () => chooseServer(otherServer))}</div>
                ) : null}
              </>,
            )
          : null}
        {server === "moviez" && status === "ready" && reachable !== false && !isSama && !source && !sourceFail
          ? stateBox(
              <>
                <div className="mfp-spin" aria-hidden="true" />
                <p>{reviving ? "Reconnexion au flux…" : "Préparation du flux…"}</p>
              </>,
            )
          : null}
        {server === "moviez" && status === "ready" && reachable !== false && sourceFail && !isSama
          ? stateBox(
              <>
                <h3>{noStream ? "Aucun fichier pour ce titre" : "Source indisponible"}</h3>
                <p>
                  {noStream
                    ? "La source ne propose aucun fichier pour ce titre : réessayer n'y changera rien pour le moment."
                    : "Le flux n'a pas pu être récupéré à l'instant. Réessaie dans un moment."}
                </p>
                <div className="mfp-state-actions">
                  {noStream
                    ? null
                    : pill(
                        "Réessayer",
                        () => {
                          reviveTries.current = 0;
                          reviveAt.current = null;
                          setSourceFail(false);
                          setCheckTick((value) => value + 1);
                        },
                        true,
                      )}
                  {otherServer !== server ? pill("Essayer un autre serveur", () => chooseServer(otherServer)) : null}
                </div>
              </>,
            )
          : null}
        {server === "vfstream" && vf.state === "loading"
          ? stateBox(
              <>
                <div className="mfp-spin" aria-hidden="true" />
                <p>Connexion à VFStream…</p>
              </>,
            )
          : null}
        {server === "vfstream" && vf.state === "empty"
          ? stateBox(
              <>
                <h3>VFStream ne propose pas ce film</h3>
                <p>Cette source n&apos;a pas encore ce titre. Le lecteur MetalFlix reste disponible.</p>
                <div className="mfp-state-actions">{pill("Revenir à MetalFlix", () => setServer("moviez"))}</div>
              </>,
            )
          : null}
        {server === "vfstream" && vf.state === "error"
          ? stateBox(
              <>
                <h3>VFStream injoignable</h3>
                <p>La base des hébergeurs n&apos;a pas répondu. Réessaie dans un moment.</p>
                <div className="mfp-state-actions">
                  {pill("Réessayer", () => setVfTry((value) => value + 1), true)}
                  {pill("Revenir à MetalFlix", () => setServer("moviez"))}
                </div>
              </>,
            )
          : null}
        {server === "metalflix2" && mf2.state === "loading"
          ? stateBox(
              <>
                <div className="mfp-spin" aria-hidden="true" />
                <p>Résolution du flux MetalFlix-2…</p>
              </>,
            )
          : null}
        {server === "metalflix2" && mf2.state === "failed"
          ? stateBox(
              <>
                <h3>MetalFlix-2 n&apos;a pas de flux</h3>
                <p>{mf2.result?.detail || "La source n'a pas répondu."}</p>
                <div className="mfp-state-actions">
                  {pill(
                    "Réessayer",
                    () => {
                      mf2Reloads.current = 0;
                      setMf2Force((value) => value + 1);
                    },
                    true,
                  )}
                  {pill("Revenir à MetalFlix", () => setServer("moviez"))}
                </div>
              </>,
            )
          : null}
        {server === "metalflix4" && mf4Series && mf4SeriesError
          ? stateBox(
              <>
                <h3>Flux HLS indisponible</h3>
                <p>{mf4SeriesError}. Aucun autre serveur ne lit cet épisode pour le moment.</p>
                <div className="mfp-state-actions">
                  {pill(
                    "Réessayer",
                    () => {
                      failedServers.current.clear();
                      setMf4SeriesError("");
                    },
                    true,
                  )}
                  {providerOf("metalflix3").enabled()
                    ? pill("Essayer MetalFlix - 3", () => chooseServer("metalflix3"))
                    : null}
                </div>
              </>,
            )
          : null}
        {status === "ready" && reachable === false
          ? stateBox(
              <>
                <h3>Lecteur indisponible pour le moment</h3>
                <p>
                  L&apos;hébergement du lecteur a atteint sa limite de la journée. La lecture revient d&apos;elle-même
                  vers 00:00 UTC.
                </p>
                <div className="mfp-state-actions">{pill("Réessayer", () => setCheckTick((value) => value + 1), true)}</div>
              </>,
            )
          : null}

        {/* Diffusion en cours sur une télé. */}
        <div className={`cast-overlay${castDevice && ownVideo ? " active" : ""}`}>
          <div className="cast-pulse-ring">{castIcon(32)}</div>
          <div style={{ fontSize: "1.18rem", fontWeight: 700 }}>Diffusion sur {castDevice ?? "la télé"}</div>
          <div style={{ fontSize: "0.86rem", color: "var(--text-secondary)" }}>
            {subject.title} • Qualité {qualityLabel}
          </div>
          <button type="button" className="glass-pill-btn crimson" style={{ marginTop: 6 }} onClick={startCast}>
            Arrêter la diffusion
          </button>
        </div>

        <div className={`buffer-spinner${ownVideo && play.stalled ? " active" : ""}`} />

        <div key={`c${flash?.n ?? 0}`} className={`center-feedback${flash && (flash.kind === "play" || flash.kind === "pause") ? " flash" : ""}`}>
          {flash?.kind === "play" ? ICON_PLAY : flash?.kind === "pause" ? ICON_PAUSE : null}
        </div>
        <div key={`l${flash?.n ?? 0}`} className={`seek-burst left${flash?.kind === "back" ? " flash" : ""}`}>
          ↺ −10s
        </div>
        <div key={`r${flash?.n ?? 0}`} className={`seek-burst right${flash?.kind === "fwd" ? " flash" : ""}`}>
          +10s ↻
        </div>

        <div className="subtitle-layer">
          <span className="subtitle-line">{sub !== "off" ? cue : ""}</span>
        </div>

        {/* Écran de pause : logo, résumé, « Reprendre la lecture ». */}
        <div
          className={`pause-overlay${pauseVisible ? " visible" : ""}`}
          onClick={(event) => {
            if (event.target === event.currentTarget) toggleFx();
          }}
        >
          <div className="pause-card">
            <div className="pause-status-row">
              <span className="pause-pill">{blocked && play.current < 0.5 ? "▶ Prêt" : "❚❚ En pause"}</span>
              <span>
                {[
                  subject.type === "series" ? `Saison ${season} • Épisode ${episode}` : "",
                  subject.year ? String(subject.year) : "",
                  play.duration ? fmt(play.duration) : "",
                  subject.rating ? `★ ${subject.rating.toFixed(1)}` : "",
                ]
                  .filter(Boolean)
                  .join(" • ")}
              </span>
            </div>
            {subject.logo ? (
              <img className="pause-title-logo" src={subject.logo} alt={subject.title} />
            ) : (
              <h2 className="pause-title-fallback">{subject.title}</h2>
            )}
            <p className="pause-synopsis">{subject.overview || details?.plot || "Lecture en pause sur METALFLIX."}</p>
            <button
              type="button"
              className="pause-resume-btn"
              onClick={(event) => {
                event.stopPropagation();
                videoRef.current?.play().catch(() => setBlocked(true));
                setBlocked(false);
              }}
            >
              <svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor">
                <polygon points="6 3 20 12 6 21 6 3" />
              </svg>
              {blocked && play.current < 0.5 ? "Lancer la lecture" : "Reprendre la lecture"}
            </button>
          </div>
        </div>

        {/* Barre du haut. */}
        <header className="hud-top">
          <div className="hud-title-group">
            <span className="brand-pill">METALFLIX</span>
            <div className="hud-meta-stack">
              <div className="hud-media-title">
                <span>{subject.title}</span>
                {ownVideo && (height || levels.length) ? (
                  <span className="pop-badge" style={{ background: "rgba(229,9,20,0.85)", color: "#fff" }}>
                    {qualityLabel}
                  </span>
                ) : null}
              </div>
              <div className="hud-ep-sub">
                {subject.type === "series"
                  ? `Saison ${season} • Épisode ${episode}${episodeList.length ? ` / ${episodeList[episodeList.length - 1]}` : ""} • ${langLabel(lang)}`
                  : `Film complet • ${langLabel(lang)}${ownVideo ? ` • ${qualityLabel}` : ""}`}
              </div>
            </div>
          </div>

          <div className="hud-top-actions">
            {embed ? null : (<>
            {frameMode && languageOptions.length > 1 ? (
              <div className="popover-wrap">
                <button type="button" className="glass-pill-btn" onClick={() => setPop(pop === "lang" ? null : "lang")}>
                  <span>{langLabel(lang)}</span>
                </button>
                <div className={`popover-menu down${pop === "lang" ? " open" : ""}`}>
                  <div className="pop-title">Langue</div>
                  {languageOptions.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className={`pop-option${lang === option.value ? " selected" : ""}`}
                      onClick={() => {
                        setLang(option.value as MoviezLang);
                        setPop(null);
                      }}
                    >
                      <span>{option.label}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            {serverMenuSize > 1 ? (
              <div className="popover-wrap">
                <button type="button" className="glass-pill-btn" onClick={() => setPop(pop === "source" ? null : "source")}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                    <rect x="2" y="3" width="20" height="7" rx="2" />
                    <rect x="2" y="14" width="20" height="7" rx="2" />
                  </svg>
                  <span className="hide-sm">{providerOf(server)?.label() ?? "Serveur"}</span>
                </button>
                <div className={`popover-menu down${pop === "source" ? " open" : ""}`}>
                  <div className="pop-title">Serveur</div>
                  {serverChoices.map((provider) => (
                    <button
                      key={provider.id()}
                      type="button"
                      className={`pop-option${server === provider.id() ? " selected" : ""}`}
                      onClick={() => {
                        chooseServer(provider.id() as ServerId);
                      }}
                    >
                      <span>{provider.label()}</span>
                    </button>
                  ))}
                  {server === "vfstream" && vf.state === "ready" && vf.title ? (
                    <>
                      <div className="pop-divider" />
                      <div className="pop-title">Hébergeur</div>
                      {vf.title.servers.map((entry, index) => (
                        <button
                          key={index}
                          type="button"
                          className={`pop-option${vfServer === index ? " selected" : ""}`}
                          onClick={() => {
                            setVfServer(index);
                            setPop(null);
                          }}
                        >
                          <span>{entry.name}</span>
                          {entry.premium ? <span className="pop-badge">sans pub</span> : null}
                        </button>
                      ))}
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
            {subject.type === "series" ? (
              <button
                type="button"
                className={`glass-pill-btn${drawer ? " is-on" : ""}`}
                onClick={() => {
                  setPop(null);
                  setDrawer((value) => !value);
                }}
              >
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                  <rect x="3" y="4" width="18" height="16" rx="2" />
                  <path d="M7 8h10M7 12h10M7 16h6" />
                </svg>
                <span className="hide-sm">Épisodes</span>
              </button>
            ) : null}
            <button type="button" className="glass-pill-btn" onClick={onClose} aria-label="Fermer le lecteur">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
              <span className="hide-sm">Fermer</span>
            </button>
            </>)}
          </div>
        </header>

        <button
          type="button"
          className={`skip-intro-pill${introVisible ? " visible" : ""}`}
          onClick={() => {
            const target = videoRef.current;
            if (!target) return;
            target.currentTime = Math.min(play.duration - 30, 90);
            say("Introduction passée");
          }}
        >
          Passer l&apos;intro →
        </button>

        {/* Épisode suivant / saison suivante / fin du film. */}
        <div className={`upnext-card${upVisible ? " visible" : ""}`} role="dialog" aria-label="Lecture suivante">
          {nextEpisode ? (
            <>
              <div className={`upnext-eyebrow${nextIsSeason ? " season-badge" : ""}`}>
                {nextIsSeason ? `SAISON SUIVANTE DANS ${Math.max(0, upCount)}s` : `ÉPISODE SUIVANT DANS ${Math.max(0, upCount)}s`}
              </div>
              <div className="upnext-title">
                Saison {nextEpisode.season} • Épisode {nextEpisode.episode}
              </div>
              <div className="upnext-sub">
                {nextIsSeason
                  ? `Dernier épisode de la Saison ${season} terminé — passage à la Saison ${nextEpisode.season}`
                  : `${subject.title} — Suite immédiate`}
              </div>
              <div className="upnext-progress-bar">
                <div className="upnext-progress-fill" style={{ width: `${(Math.max(0, upCount) / 10) * 100}%` }} />
              </div>
              <div className="upnext-actions">
                <button type="button" className="btn-upnext-go" onClick={goNext}>
                  {nextIsSeason ? `▶ Saison ${nextEpisode.season}` : "▶ Épisode suivant"}
                </button>
                <button type="button" className="btn-upnext-cancel" onClick={() => setUpDismissed(true)}>
                  Annuler
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="upnext-eyebrow">{subject.type === "movie" ? "FIN DU FILM" : "FIN DE LA SÉRIE"}</div>
              <div className="upnext-title">{subject.title}</div>
              <div className="upnext-sub">Lecture terminée — souhaitez-vous revoir depuis le début ?</div>
              <div className="upnext-progress-bar">
                <div className="upnext-progress-fill" style={{ width: "100%" }} />
              </div>
              <div className="upnext-actions">
                <button
                  type="button"
                  className="btn-upnext-go"
                  onClick={() => {
                    const target = videoRef.current;
                    if (!target) return;
                    target.currentTime = 0;
                    target.play().catch(() => setBlocked(true));
                    setUpDismissed(true);
                  }}
                >
                  ↺ Revoir
                </button>
                <button type="button" className="btn-upnext-cancel" onClick={() => setUpDismissed(true)}>
                  Annuler
                </button>
              </div>
            </>
          )}
        </div>

        <div className={`player-toast${toast ? " show" : ""}`}>{toast}</div>

        {/* Saisons & épisodes : la vraie liste (épisodes sortis seulement). */}
        {subject.type === "series" ? (
          <aside className={`episodes-drawer${drawer ? " open" : ""}`} aria-label="Liste des saisons et épisodes">
            <div className="drawer-head">
              <div style={{ fontSize: "1.05rem", fontWeight: 700 }}>Saisons &amp; Épisodes</div>
              <button type="button" className="ctrl-btn" aria-label="Fermer" onClick={() => setDrawer(false)}>
                ✕
              </button>
            </div>
            <div className="drawer-seasons">
              {seasonList.map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`season-tab${value === drawerSeason ? " active" : ""}`}
                  onClick={() => setDrawerSeason(value)}
                >
                  Saison {value}
                </button>
              ))}
            </div>
            <div className="drawer-ep-list">
              {(() => {
                const list = episodesOf(drawerSeason);
                return list.map((value, index) => {
                  const current = drawerSeason === season && value === episode;
                  return (
                    <button
                      key={value}
                      type="button"
                      className={`drawer-ep-item${current ? " current" : ""}`}
                      onClick={() => {
                        setSeason(drawerSeason);
                        setEpisode(value);
                        setDrawer(false);
                        say(`Lecture : S${drawerSeason} • Épisode ${value}`);
                      }}
                    >
                      <div>
                        <div style={{ fontSize: "0.88rem", fontWeight: 700 }}>
                          Épisode {value}
                          {index === list.length - 1 ? " • Final de saison" : ""}
                        </div>
                        <div style={{ fontSize: "0.74rem", color: "var(--text-secondary)" }}>
                          S{drawerSeason} Ép.{value}
                          {current && play.duration ? ` • ${fmt(play.duration)}` : ""}
                        </div>
                      </div>
                      <span className="pop-badge" style={current ? { background: "#e50914", color: "#fff" } : undefined}>
                        {current ? "En cours" : "▶"}
                      </span>
                    </button>
                  );
                });
              })()}
            </div>
          </aside>
        ) : null}

        {/* Barre du bas (seulement quand c'est notre propre vidéo). */}
        {ownVideo ? (
          <footer className="hud-bottom">
            <div
              ref={timelineRef}
              className={`timeline-wrap${scrubbing ? " dragging" : ""}`}
              onPointerDown={(event) => {
                setScrubbing(true);
                event.currentTarget.setPointerCapture(event.pointerId);
                seekToRatio(ratioAt(event.clientX));
              }}
              onPointerMove={(event) => {
                const ratio = ratioAt(event.clientX);
                setHover(ratio);
                if (scrubbing) seekToRatio(ratio);
              }}
              onPointerUp={(event) => {
                if (!scrubbing) return;
                setScrubbing(false);
                event.currentTarget.releasePointerCapture(event.pointerId);
              }}
              onPointerLeave={() => setHover(null)}
            >
              <div className="timeline-tooltip" style={{ left: `${(hover ?? pct / 100) * 100}%` }}>
                {fmt((hover ?? pct / 100) * play.duration)}
              </div>
              <div className="timeline-track">
                <div className="timeline-buffered" style={{ width: `${bufPct}%` }} />
                <div className="timeline-fill" style={{ width: `${pct}%` }} />
                <div className="timeline-thumb" style={{ left: `${pct}%` }} />
              </div>
            </div>

            <div className="controls-row">
              <div className="controls-left">
                <button
                  type="button"
                  className="ctrl-btn mfp-play-btn"
                  title="Lecture / Pause (Espace)"
                  aria-label={play.playing ? "Pause" : "Lecture"}
                  onClick={toggleFx}
                >
                  {play.playing ? ICON_PAUSE : ICON_PLAY}
                </button>
                <button type="button" className="ctrl-btn" title="Reculer de 10 secondes (←)" aria-label="Reculer de 10 secondes" onClick={() => seekFx(-10)}>
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
                    <path d="M3 3v5h5" />
                    <text x="12" y="15.2" textAnchor="middle" fill="currentColor" stroke="none" fontSize="7.2" fontWeight="800" fontFamily="Outfit, sans-serif">
                      10
                    </text>
                  </svg>
                </button>
                <button type="button" className="ctrl-btn" title="Avancer de 10 secondes (→)" aria-label="Avancer de 10 secondes" onClick={() => seekFx(10)}>
                  <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M21 12a9 9 0 1 1-3-6.7L21 8" />
                    <path d="M21 3v5h-5" />
                    <text x="12" y="15.2" textAnchor="middle" fill="currentColor" stroke="none" fontSize="7.2" fontWeight="800" fontFamily="Outfit, sans-serif">
                      10
                    </text>
                  </svg>
                </button>

                <div className="volume-group">
                  <button
                    type="button"
                    className="ctrl-btn"
                    title="Muet (M)"
                    aria-label={play.muted ? "Activer le son" : "Couper le son"}
                    onClick={() => {
                      toggleMute();
                      say(play.muted ? `Volume : ${Math.round(play.volume * 100)}%` : "Son coupé");
                    }}
                  >
                    {volumeLevel === 0 ? (
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <line x1="23" y1="9" x2="17" y2="15" />
                        <line x1="17" y1="9" x2="23" y2="15" />
                      </svg>
                    ) : volumeLevel < 45 ? (
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                      </svg>
                    ) : (
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                        <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                      </svg>
                    )}
                  </button>
                  {/* iOS ignore le volume d'une vidéo (touches physiques seulement). */}
                  {ios ? null : (
                    <div className="volume-slider-wrap">
                      <input
                        type="range"
                        className="volume-range"
                        min={0}
                        max={100}
                        value={volumeLevel}
                        aria-label="Niveau du volume"
                        onChange={(event) => setVolume(Number(event.target.value) / 100)}
                      />
                      <span className="volume-pct">{volumeLevel}%</span>
                    </div>
                  )}
                </div>

                <div className="time-display" title="Cliquer pour basculer temps total / restant" onClick={() => setRemaining((value) => !value)}>
                  <span>{fmt(play.current)}</span>{" "}
                  <span className="muted-dur">
                    / <span>{remaining ? `-${fmt(Math.max(0, play.duration - play.current))}` : fmt(play.duration)}</span>
                  </span>
                </div>
              </div>

              <div className="controls-right">
                {subject.type === "series" && nextEpisode ? (
                  <button type="button" className={`ctrl-btn-wide${nextIsSeason ? " season-mode" : ""}`} onClick={goNext}>
                    <span className="wide-label">{nextIsSeason ? `Saison ${nextEpisode.season}` : "Ép. suivant"}</span>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
                      <path d="M5 4l10 8-10 8V4zm12 0h2v16h-2V4z" />
                    </svg>
                  </button>
                ) : null}

                {/* Audio & sous-titres */}
                <div className="popover-wrap">
                  <button
                    type="button"
                    className={`ctrl-btn${sub !== "off" ? " active-feature" : ""}`}
                    title="Audio & Sous-titres"
                    aria-label="Audio et Sous-titres"
                    onClick={() => setPop(pop === "subs" ? null : "subs")}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="2" y="5" width="20" height="14" rx="2" />
                      <path d="M7 15h4M13 15h4M7 11h2M11 11h6" />
                    </svg>
                  </button>
                  <div className={`popover-menu wide${pop === "subs" ? " open" : ""}`}>
                    <div className="two-col-pop">
                      <div>
                        <div className="pop-title">Audio</div>
                        {languageOptions.map((option) => (
                          <button
                            key={option.value}
                            type="button"
                            className={`pop-option${lang === option.value ? " selected" : ""}`}
                            disabled={server !== "moviez" && !isSama}
                            onClick={() => {
                              setLang(option.value as MoviezLang);
                              say(`Audio : ${option.label}`);
                            }}
                          >
                            <span>{option.label}</span>
                          </button>
                        ))}
                      </div>
                      <div>
                        <div className="pop-title">Sous-titres</div>
                        {(
                          [
                            ["off", "Désactivés"],
                            ["fr", "Français"],
                            ["en", "Anglais"],
                          ] as const
                        ).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            className={`pop-option${sub === value ? " selected" : ""}`}
                            onClick={() => {
                              setSub(value);
                              say(value === "off" ? "Sous-titres désactivés" : `Sous-titres : ${label}`);
                            }}
                          >
                            <span>{label}</span>
                            {value !== "off" ? <span className="pop-badge">VTT</span> : null}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Qualité & vitesse */}
                <div className="popover-wrap">
                  <button
                    type="button"
                    className="ctrl-btn"
                    title="Qualité vidéo & Vitesse"
                    aria-label="Qualité vidéo"
                    onClick={() => setPop(pop === "quality" ? null : "quality")}
                  >
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="3" />
                      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                    </svg>
                  </button>
                  <div className={`popover-menu${pop === "quality" ? " open" : ""}`}>
                    <div className="pop-title">Qualité vidéo</div>
                    {levels.length > 1 ? (
                      <>
                        {levels
                          .map((value, index) => ({ value, index }))
                          .sort((a, b) => b.value - a.value)
                          .map(({ value, index }) => (
                            <button
                              key={index}
                              type="button"
                              className={`pop-option${level === index ? " selected" : ""}`}
                              onClick={() => {
                                pickLevel(index);
                                say(`Qualité : ${value}p`);
                              }}
                            >
                              <span>{value >= 2160 ? "4K Ultra HD" : value >= 1080 ? "Full HD" : value >= 720 ? "HD Standard" : "SD"}</span>
                              <span className="pop-badge">{value}p</span>
                            </button>
                          ))}
                        <button
                          type="button"
                          className={`pop-option${level < 0 ? " selected" : ""}`}
                          onClick={() => {
                            pickLevel(-1);
                            say("Qualité : Auto");
                          }}
                        >
                          <span>Auto (Adaptatif)</span>
                          <span className="pop-badge">SMART</span>
                        </button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="pop-option selected" disabled>
                          <span>Qualité de la source</span>
                          <span className="pop-badge">{height ? `${height}p` : "Auto"}</span>
                        </button>
                        <p className="pop-note">Cette source ne propose qu&apos;une seule qualité pour ce titre.</p>
                      </>
                    )}
                    <div className="pop-divider" />
                    <div className="pop-title">Vitesse de lecture</div>
                    <div className="speed-row">
                      {[0.75, 1, 1.25, 1.5, 2].map((value) => (
                        <button
                          key={value}
                          type="button"
                          className={`speed-chip${speed === value ? " selected" : ""}`}
                          onClick={() => {
                            setSpeed(value);
                            say(`Vitesse : ${value}x`);
                          }}
                        >
                          {value}x
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Cast : les vraies routes disponibles sur cet appareil. */}
                <div className="popover-wrap">
                  <button
                    type="button"
                    className={`ctrl-btn${castDevice ? " active-feature" : ""}`}
                    title="Caster sur un écran"
                    aria-label="Caster"
                    onClick={() => setPop(pop === "cast" ? null : "cast")}
                  >
                    {castIcon(20)}
                  </button>
                  <div className={`popover-menu${pop === "cast" ? " open" : ""}`}>
                    <div className="pop-title">Diffuser sur un appareil</div>
                    {canGoogleCast ? (
                      <button
                        type="button"
                        className={`pop-option${castDevice ? " selected" : ""}`}
                        onClick={() => {
                          setPop(null);
                          if (!castDevice) startCast();
                        }}
                      >
                        <span>{castDevice ?? "Chromecast / Google TV"}</span>
                        <span className="pop-badge">Cast</span>
                      </button>
                    ) : null}
                    {ios ? (
                      <button type="button" className="pop-option" onClick={openInVlc}>
                        <span>Chromecast (via l&apos;app VLC)</span>
                        <span className="pop-badge">VLC</span>
                      </button>
                    ) : null}
                    {canAirPlay ? (
                      <button
                        type="button"
                        className="pop-option"
                        onClick={() => {
                          setPop(null);
                          openAirPlay();
                        }}
                      >
                        <span>Apple TV / TV AirPlay</span>
                        <span className="pop-badge">AirPlay</span>
                      </button>
                    ) : null}
                    {canRemote ? (
                      <button
                        type="button"
                        className="pop-option"
                        onClick={() => {
                          setPop(null);
                          video?.remote?.prompt?.().catch(() => {});
                        }}
                      >
                        <span>Écran à proximité</span>
                        <span className="pop-badge">TV</span>
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className={`pop-option${castDevice ? "" : " selected"}`}
                      onClick={() => {
                        setPop(null);
                        if (castDevice) startCast();
                      }}
                    >
                      <span>Cet écran (Local)</span>
                    </button>
                    {!canGoogleCast && !canAirPlay && !canRemote && !ios ? (
                      <p className="pop-note">Ce navigateur ne sait pas caster : ouvre MetalFlix dans Chrome, Edge ou Safari.</p>
                    ) : null}
                    {ios ? (
                      <p className="pop-note">
                        {vlcMissing ? "VLC n'est pas installé sur cet iPhone. " : ""}
                        <a href="https://apps.apple.com/app/vlc-media-player/id650377962" target="_blank" rel="noreferrer">
                          Installer VLC (gratuit)
                        </a>{" "}
                        ·{" "}
                        <button type="button" onClick={copyStream}>
                          {castCopied ? "Lien copié ✓" : "Copier le lien du flux"}
                        </button>
                      </p>
                    ) : null}
                  </div>
                </div>

                {canFullscreen ? (
                  <button type="button" className="ctrl-btn" title="Plein écran (F)" aria-label="Plein écran" onClick={toggleFullscreen}>
                    {fullscreen ? (
                      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
                      </svg>
                    ) : (
                      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
                      </svg>
                    )}
                  </button>
                ) : null}
              </div>
            </div>
          </footer>
        ) : null}
      </div>
    </div>
  );

  if (embed) return createPortal(player, embed);

  return (
    <div className="mf-modal" role="dialog" aria-modal="true" aria-label={`${subject.title} — fiche et lecteur`}>
      <button type="button" className="mf-modal__backdrop" aria-label="Fermer" onClick={onClose} />
      <div
        ref={panelRef}
        className={`mf-modal__panel${stage === "detail" ? " mf-modal__panel--detail" : " mf-modal__panel--play"}`}
      >
        {stage === "detail" ? sheet : player}
      </div>
    </div>
  );
}
