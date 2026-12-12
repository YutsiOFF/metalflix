import { useEffect, useState } from "react";
import PlayerModal, { type PlayerControl, type PlayerServersInfo, type PlaySubject } from "../components/PlayerModal";

/** Un titre tel que le site (site.js) le manipule : la forme TMDB normalisée. */
interface SiteItem {
  id: number;
  media_type: "movie" | "tv";
  title: string;
  poster_path?: string | null;
  release_date?: string;
  overview?: string;
  vote_average?: number;
  number_of_seasons?: number;
}

interface OpenRequest {
  item: SiteItem;
  anime?: boolean;
  /** Nombre de saisons déjà filtré par le site (TMDB). */
  seasons?: number | null;
  /** Logo officiel du titre (TMDB), pour l'écran de pause. */
  logo?: string | null;
  initial?: { season: number; episode: number; progress?: number; seconds?: number };
  /** Vue lecture de la fiche : le lecteur s'affiche dans cet élément (sinon plein écran). */
  embed?: HTMLElement | null;
}

interface SiteBridge {
  isInWatchlist: (item: SiteItem) => boolean;
  toggleWatchlist: (item: SiteItem) => void;
  progress: (item: SiteItem, update: { season: number; episode: number; ratio: number; seconds?: number }) => void;
  reset: () => void;
  servers?: (info: PlayerServersInfo) => void;
  playerClosed?: () => void;
}

type Win = Window & {
  MetalFlixPlayer?: {
    open: (request: OpenRequest) => void;
    close: () => void;
    setServer: (id: string) => void;
    setLang: (value: string) => void;
  };
  __mfSite?: SiteBridge;
};

// Le site peut demander le lecteur avant le premier rendu de React : la
// demande attend ici et part dès que l'hôte est monté.
let pending: OpenRequest | null = null;
let deliver: ((request: OpenRequest | null) => void) | null = null;
const control: { current: PlayerControl | null } = { current: null };
(window as Win).MetalFlixPlayer = {
  open(request) {
    if (deliver) deliver(request);
    else pending = request;
  },
  close() {
    pending = null;
    deliver?.(null);
  },
  setServer(id) {
    control.current?.setServer(id);
  },
  setLang(value) {
    control.current?.setLang(value);
  },
};

const POSTER = "https://image.tmdb.org/t/p/w500";

/**
 * Le vrai lecteur MetalFlix (Moviez, VF / VOSTFR, épisodes, qualité, cast)
 * ouvert par-dessus la fiche du site. La progression repart vers le site, qui
 * remplit « Reprendre la lecture » et « Déjà vus ».
 */
export default function PlayerHost() {
  const [request, setRequest] = useState<(OpenRequest & { key: number }) | null>(null);

  useEffect(() => {
    deliver = (next) => setRequest(next ? { ...next, key: Date.now() } : null);
    if (pending) {
      deliver(pending);
      pending = null;
    }
    return () => {
      deliver = null;
    };
  }, []);

  if (!request) return null;
  const { item, anime, initial, logo, embed, seasons } = request;
  const site = (window as Win).__mfSite;
  const series = item.media_type === "tv";
  const subject: PlaySubject = {
    id: item.id,
    type: series ? "series" : "movie",
    title: item.title,
    poster: item.poster_path ? `${POSTER}${item.poster_path}` : undefined,
    year: Number((item.release_date ?? "").slice(0, 4)) || null,
    anime: Boolean(anime),
    seasons: seasons ?? item.number_of_seasons ?? null,
    category: anime ? "anime" : series ? "serie" : "film",
    overview: item.overview || undefined,
    logo: logo || undefined,
    rating: item.vote_average || undefined,
  };

  return (
    <PlayerModal
      key={request.key}
      subject={subject}
      initial={initial}
      wanted={site?.isInWatchlist(item) ?? false}
      onToggleWatch={() => site?.toggleWatchlist(item)}
      onProgress={(update) => site?.progress(item, update)}
      embed={embed ?? null}
      controlRef={control}
      onServers={(info) => site?.servers?.(info)}
      onClose={() => {
        site?.reset();
        setRequest(null);
        if (embed) site?.playerClosed?.();
      }}
    />
  );
}
