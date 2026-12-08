import { useEffect, useMemo, useRef, useState } from "react";
import { Film, Flame, Sparkles, TrendingUp, Tv } from "lucide-react";
import {
  GENRE_LABEL,
  GENRE_ORDER,
  PAGE_SIZE,
  PLATFORM_LABEL,
  findTitle,
  heroPicks,
  loadCatalog,
  loadFreshAdditions,
  loadRestCatalog,
  mergeTitles,
  searchTitles,
  type GenreKey,
  type PlatformKey,
  type Title,
} from "./lib/catalog";
import { buildSagas, loadSagaSources, type SagaSource } from "./lib/sagas";
import SagasPage from "./components/SagasPage";
import { STUDIO_LABEL, loadStudios, titleKey, type StudioKey, type StudioSets } from "./lib/studios";
import { loadTurc, turcRank } from "./lib/turc";
import { isTv, setAppBack } from "./lib/tv";
import { currentProfileId, listProfiles, signOut, type Profile } from "./lib/accounts";
import {
  clearHistory,
  markDone,
  LOCAL_PROFILE_ID,
  readLibrary,
  recordProgress,
  recordWatch,
  removeHistory,
  snapshotOf,
  toggleWatchlist,
  type HistoryEntry,
  type Library,
  type LibraryItem,
} from "./lib/library";
import Navbar, { type NavKey } from "./components/Navbar";
import Hero from "./components/Hero";
import ResumeRail from "./components/ResumeRail";
import TopRail from "./components/TopRail";
import Rail from "./components/Rail";
import Showcase from "./components/Showcase";
import SagaRail from "./components/SagaRail";
import BrandsStrip, { type BrandTile } from "./components/BrandsStrip";
import BrowseView, { type BrowseSort, type BrowseTab, type GenreFilter } from "./components/BrowseView";
import PlayerModal, { type PlaySubject } from "./components/PlayerModal";
import DirectLookup from "./components/DirectLookup";
import AccountModal from "./components/AccountModal";
import AccountPage from "./components/AccountPage";
import InstallButton from "./components/InstallButton";
import UpdateNotice from "./components/UpdateNotice";
import { bestMovies, bestSeries, noteOf, posterItems, trending as trendingRow } from "./selectors";

type Route =
  | { name: "home" }
  | { name: "account" }
  | { name: "sagas"; id: string | null }
  | { name: "title"; id: number };

/** Le bandeau de la maquette : mêmes huit tuiles, dans le même ordre,
    avec les mêmes halos. */
const BRANDS: { key: string; label: string; glow: string }[] = [
  { key: "disney", label: "Disney", glow: "rgba(0, 114, 210, 0.35)" },
  { key: "pixar", label: "Pixar", glow: "rgba(255, 255, 255, 0.25)" },
  { key: "marvel", label: "Marvel", glow: "rgba(230, 36, 41, 0.42)" },
  { key: "dc", label: "DC Comics", glow: "rgba(4, 118, 242, 0.42)" },
  { key: "canal", label: "Canal+", glow: "rgba(255, 255, 255, 0.3)" },
  { key: "netflix", label: "Netflix Originals", glow: "rgba(229, 9, 20, 0.45)" },
  { key: "starwars", label: "Star Wars", glow: "rgba(255, 215, 0, 0.3)" },
  { key: "appletv", label: "Apple TV+", glow: "rgba(255, 255, 255, 0.28)" },
];

const SECTION_OF: Record<Exclude<NavKey, "home">, string> = {
  top10: "section-top10-series",
  series: "section-series",
  movies: "section-movies",
  sagas: "section-sagas",
  continue: "section-continue",
};

const CURRENT_YEAR = new Date().getFullYear();

/**
 * L'écran de lancement anime les 2,25 premières secondes : le catalogue, les
 * sagas et les studios ne se chargent qu'à sa fin, sinon leur lecture et leur
 * rendu coupent l'animation.
 */
function afterSplash(run: () => void): () => void {
  if (!document.body.classList.contains("splash-lock")) {
    run();
    return () => undefined;
  }
  const onDone = () => run();
  window.addEventListener("metalflix:splash-done", onDone, { once: true });
  return () => window.removeEventListener("metalflix:splash-done", onDone);
}

function parseHash(): Route {
  const hash = window.location.hash;
  const match = /^#\/t\/(\d+)/.exec(hash);
  if (match) return { name: "title", id: Number(match[1]) };
  if (hash.startsWith("#/compte")) return { name: "account" };
  const saga = /^#\/sagas(?:\/(Q\d+))?/.exec(hash);
  if (saga) return { name: "sagas", id: saga[1] ?? null };
  return { name: "home" };
}

function subjectFor(catalog: Title[], id: number): PlaySubject | null {
  const item = findTitle(catalog, id);
  if (!item) return null;
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    poster: item.poster,
    year: item.year,
    category: item.category,
    genres: item.genres,
    source: item.source,
    slug: item.slug,
  };
}

export default function App() {
  const [route, setRoute] = useState<Route>(parseHash);
  // La page sous un titre ouvert : la fiche passe aussi par-dessus les sagas.
  const [backPage, setBackPage] = useState<Route>(() => {
    const first = parseHash();
    return first.name === "title" ? { name: "home" } : first;
  });
  useEffect(() => {
    if (route.name !== "title") setBackPage(route);
  }, [route]);
  const page = route.name === "title" ? backPage : route;

  // Les sagas sont chargées une fois (Wikidata, cache une semaine), pour la
  // page Sagas comme pour la rangée de l'accueil.
  const [sagaSources, setSagaSources] = useState<SagaSource[] | null>(null);
  const [sagasFailed, setSagasFailed] = useState(false);
  useEffect(() => {
    if (sagaSources) return;
    let alive = true;
    const stop = afterSplash(() => {
      setSagasFailed(false);
      loadSagaSources()
        .then((sources) => {
          if (alive) setSagaSources(sources);
        })
        .catch(() => {
          if (alive) setSagasFailed(true);
        });
    });
    return () => {
      alive = false;
      stop();
    };
  }, [sagaSources]);

  const [view, setView] = useState<"home" | "browse">("home");
  const [navKey, setNavKey] = useState<NavKey>("home");
  const [tab, setTab] = useState<BrowseTab>("all");
  const [genre, setGenre] = useState<GenreFilter>("all");
  const [sort, setSort] = useState<BrowseSort>("default");
  const [platform, setPlatform] = useState<PlatformKey | "all">("all");
  // Marvel / DC : une tuile de studio filtre comme une tuile de chaîne.
  const [studio, setStudio] = useState<StudioKey | "all">("all");
  // Tuile du bandeau actuellement active (elle ne correspond pas toujours à
  // l'état de filtre : Pixar = Disney + animation, Star Wars = sagas).
  const [activeBrandKey, setActiveBrandKey] = useState<string | null>(null);
  const [studioSets, setStudioSets] = useState<StudioSets | null>(null);
  // Titres turcs connus de Wikidata (en plus de la liste du build).
  const [turcLive, setTurcLive] = useState<Map<string, number> | null>(null);
  useEffect(() => {
    let alive = true;
    const stop = afterSplash(() => {
      loadStudios()
        .then((sets) => {
          if (alive) setStudioSets(sets);
        })
        .catch(() => {});
      loadTurc()
        .then((map) => {
          if (alive) setTurcLive(map);
        })
        .catch(() => {});
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);

  const [query, setQuery] = useState("");
  const [visible, setVisible] = useState(PAGE_SIZE);
  const [manual, setManual] = useState<PlaySubject | null>(null);
  const [resume, setResume] = useState<{
    id: number;
    season: number;
    episode: number;
    /** 0–1, la position atteinte dans cet épisode. */
    progress?: number;
    /** La même position en secondes : elle ne dépend pas de la durée estimée. */
    seconds?: number;
  } | null>(null);
  const [authOpen, setAuthOpen] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(() => {
    const id = currentProfileId();
    return id ? listProfiles().find((p) => p.id === id) ?? null : null;
  });
  // Sans profil, l'historique et la reprise fonctionnent sous un id local.
  const libId = profile?.id ?? LOCAL_PROFILE_ID;
  const [library, setLibrary] = useState<Library>(() => readLibrary(profile ? profile.id : LOCAL_PROFILE_ID));
  const progressRef = useRef({ key: "", ratio: -1 });

  const [catalog, setCatalog] = useState<Title[]>([]);
  const sagas = useMemo(
    () => (sagaSources && catalog.length ? buildSagas(sagaSources, catalog) : null),
    [sagaSources, catalog],
  );
  const [loading, setLoading] = useState(true);

  // Le hero : cinq des meilleurs films récents, tirés à chaque visite.
  const [heroDraw, setHeroDraw] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => setHeroDraw((value) => value + 1), 5 * 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);
  const [featured, setFeatured] = useState<Title[]>([]);
  const catalogRef = useRef(catalog);
  catalogRef.current = catalog;
  const hasCatalog = catalog.length > 0;
  useEffect(() => {
    if (hasCatalog) setFeatured(heroPicks(catalogRef.current, 5));
  }, [hasCatalog, heroDraw]);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    let alive = true;
    const stop = afterSplash(() => {
      loadCatalog().then((items) => {
        if (!alive) return;
        setCatalog(items);
        setLoading(false);
        // Le reste du catalogue arrive dans un second fichier : compteurs,
        // recherche et pagination s'élargissent sans retarder le premier rendu.
        loadRestCatalog((all) => {
          if (alive) setCatalog(all);
        });
        // Le build est un instantané : l'API dit ce qu'elle a gagné depuis.
        loadFreshAdditions().then((added) => {
          if (alive && added.length) setCatalog((all) => mergeTitles(all, added));
        });
      });
    });
    return () => {
      alive = false;
      stop();
    };
  }, []);

  useEffect(() => setVisible(PAGE_SIZE), [query, tab, genre, sort, platform, studio]);

  const wantedIds = useMemo(() => new Set(library.watchlist.map((item) => item.id)), [library.watchlist]);

  /** Commencés mais pas finis, du plus récent au plus ancien. */
  const resumable = useMemo(
    () => library.history.filter((item) => !item.done && (item.progress ?? 0) < 0.95).slice(0, 12),
    [library.history],
  );

  const genreOptions = useMemo(() => {
    const counts = new Map<GenreKey, number>();
    for (const item of catalog) for (const key of item.genres) counts.set(key, (counts.get(key) ?? 0) + 1);
    return [
      { value: "all" as const, label: "Tous les genres", count: catalog.length },
      ...GENRE_ORDER.map((key) => ({ value: key as GenreFilter, label: GENRE_LABEL[key], count: counts.get(key) ?? 0 })),
      {
        value: "turc" as const,
        label: "Turc",
        count: catalog.filter((item) => turcRank(item, turcLive) !== undefined).length,
      },
    ];
  }, [catalog, turcLive]);

  const pool = useMemo(() => {
    return catalog.filter((item) => {
      if (!item.poster) return false;
      if (tab === "film" && item.category !== "film") return false;
      if (tab === "serie" && item.category !== "serie") return false;
      if (genre === "turc") {
        if (turcRank(item, turcLive) === undefined) return false;
      } else if (genre !== "all" && !item.genres.includes(genre)) return false;
      if (platform !== "all" && !item.platforms.includes(platform)) return false;
      if (studio !== "all" && !(studioSets?.[studio].has(titleKey(item)) ?? false)) return false;
      return true;
    });
  }, [catalog, genre, platform, studio, studioSets, tab, turcLive]);

  const results = useMemo(() => {
    const list = searchTitles(query, pool);
    // Genre Turc, tri par défaut : les plus populaires d'abord.
    if (genre === "turc" && sort === "default" && !query.trim()) {
      return [...list].sort((a, b) => (turcRank(a, turcLive) ?? 0) - (turcRank(b, turcLive) ?? 0));
    }
    if (sort === "recent") return [...list].sort((a, b) => b.year - a.year);
    if (sort === "oldest") return [...list].sort((a, b) => a.year - b.year);
    if (sort === "rated") {
      return [...list].sort((a, b) => (noteOf(b) ?? 0) - (noteOf(a) ?? 0) || b.year - a.year);
    }
    return list;
  }, [genre, pool, query, sort, turcLive]);

  const numeric = /^\d+$/.test(query.trim());
  const numericHit = numeric ? findTitle(catalog, Number(query.trim())) : undefined;

  const routeSubject = route.name === "title" ? subjectFor(catalog, route.id) : null;
  const openSubject = manual ?? routeSubject;
  const openDone = openSubject ? library.history.find((item) => item.id === openSubject.id)?.done ?? false : false;

  /** Rangées de l'accueil, toutes tirées du catalogue local / top.json. */
  const rows = useMemo(() => {
    if (!catalog.length) return null;
    const movies = bestMovies(catalog, 24);
    const series = bestSeries(catalog, 24);
    return {
      trending: trendingRow(catalog, 24),
      topMovies: movies.slice(0, 10),
      movies,
      topSeries: series.slice(0, 10),
      series,
      turc: posterItems(catalog.filter((item) => turcRank(item, turcLive) !== undefined))
        .sort((a, b) => (turcRank(a, turcLive) ?? 0) - (turcRank(b, turcLive) ?? 0))
        .slice(0, 24),
    };
  }, [catalog, turcLive]);

  /**
   * Les huit tuiles du bandeau, toujours affichées (comme la maquette). Seul
   * le nombre de titres change, et il ne sert qu'à l'infobulle.
   */
  const brandTiles = useMemo<BrandTile[]>(() => {
    const counts = new Map<string, number>();
    for (const item of catalog) for (const key of item.platforms) counts.set(key, (counts.get(key) ?? 0) + 1);
    const pixar = catalog.filter((item) => item.platforms.includes("disney") && item.genres.includes("animation")).length;
    const wars = (sagas ?? [])
      .filter((saga) => saga.name.toLowerCase().includes("star wars"))
      .reduce((total, saga) => total + saga.films.length, 0);

    return BRANDS.map((brand) => {
      let count = 0;
      if (brand.key === "marvel" || brand.key === "dc") {
        count = studioSets ? catalog.filter((item) => studioSets[brand.key as StudioKey].has(titleKey(item))).length : 0;
      } else if (brand.key === "pixar") {
        count = pixar;
      } else if (brand.key === "starwars") {
        count = wars;
      } else {
        count = counts.get(brand.key) ?? 0;
      }
      return { ...brand, count };
    });
  }, [catalog, sagas, studioSets]);

  const scope = useMemo(() => {
    if (studio !== "all") {
      const count = studioSets ? catalog.filter((item) => studioSets[studio].has(titleKey(item))).length : 0;
      return `${STUDIO_LABEL[studio]} · ${count.toLocaleString("fr-FR")}`;
    }
    if (platform !== "all") {
      const count = catalog.filter((item) => item.platforms.includes(platform)).length;
      return `${PLATFORM_LABEL[platform]} · ${count.toLocaleString("fr-FR")}`;
    }
    return null;
  }, [catalog, platform, studio, studioSets]);

  const pendingSection = useRef<string | null>(null);
  useEffect(() => {
    if (view !== "home") return;
    const id = pendingSection.current;
    if (!id) return;
    pendingSection.current = null;
    const frame = requestAnimationFrame(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [view, rows]);

  function openTitle(item: Title, at?: { season: number; episode: number; progress?: number; seconds?: number }) {
    setResume(at ? { id: item.id, ...at } : null);
    window.location.hash = `/t/${item.id}`;
  }

  function closePlayer() {
    setManual(null);
    setResume(null);
    const behind = backPage.name === "sagas" ? `#/sagas${backPage.id ? `/${backPage.id}` : ""}` : "";
    history.pushState("", document.title, `${window.location.pathname}${window.location.search}${behind}`);
    setRoute(parseHash());
  }

  function toggleWatch(snapshot: Omit<LibraryItem, "at">) {
    if (!profile) {
      setAuthOpen(true);
      return;
    }
    setLibrary(toggleWatchlist(profile.id, snapshot));
  }

  function onWatched(subject: PlaySubject, season: number, episode: number) {
    setLibrary(
      recordWatch(libId, {
        id: subject.id,
        title: subject.title,
        poster: subject.poster ?? null,
        year: subject.year ?? null,
        type: subject.type,
        category: subject.category ?? (subject.type === "movie" ? "film" : "serie"),
        ...(subject.type === "series" ? { season, episode } : {}),
      }),
    );
  }

  function toggleDone(id: number) {
    const current = library.history.find((item) => item.id === id)?.done ?? false;
    setLibrary(markDone(libId, id, !current));
  }

  /** Position envoyée par la page du lecteur (via le proxy). */
  function handleProgress(update: { season: number; episode: number; ratio: number; seconds?: number }) {
    const subject = openSubject;
    if (!subject) return;
    const key = `${subject.id}:${update.season}:${update.episode}`;
    const last = progressRef.current;
    if (last.key === key && Math.abs(last.ratio - update.ratio) < 0.01) return;
    progressRef.current = { key, ratio: update.ratio };

    setLibrary(() => {
      if (!readLibrary(libId).history.some((item) => item.id === subject.id)) {
        recordWatch(libId, {
          id: subject.id,
          title: subject.title,
          poster: subject.poster ?? null,
          year: subject.year ?? null,
          type: subject.type,
          category: subject.category ?? (subject.type === "movie" ? "film" : "serie"),
          ...(subject.type === "series" ? { season: update.season, episode: update.episode } : {}),
        });
      }
      return recordProgress(
        libId,
        subject.id,
        subject.type === "series" ? { season: update.season, episode: update.episode } : {},
        update.ratio,
        update.seconds,
      );
    });
  }

  function resumeFrom(entry: HistoryEntry) {
    const at = {
      season: entry.season ?? 1,
      episode: entry.episode ?? 1,
      progress: entry.progress,
      seconds: entry.seconds,
    };
    const title = findTitle(catalog, entry.id);
    if (title) {
      openTitle(title, at);
      return;
    }
    setResume({ id: entry.id, ...at });
    setManual({
      id: entry.id,
      type: entry.type,
      title: entry.title,
      poster: entry.poster ?? undefined,
      year: entry.year,
      category: entry.category,
    });
  }

  function openLibraryItem(item: LibraryItem) {
    const title = findTitle(catalog, item.id);
    if (title) {
      openTitle(title);
      return;
    }
    setManual({
      id: item.id,
      type: item.type,
      title: item.title,
      poster: item.poster ?? undefined,
      year: item.year,
      category: item.category,
    });
  }

  function handleAuthenticated(next: Profile) {
    setProfile(next);
    setLibrary(readLibrary(next.id));
    setAuthOpen(false);
  }

  function handleSignOut() {
    signOut();
    setProfile(null);
    setLibrary(readLibrary(LOCAL_PROFILE_ID));
  }

  function exportLibrary() {
    const payload = { profile: profile?.name, exportedAt: new Date().toISOString(), ...library };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `metalflix-${(profile?.name ?? "profil").toLowerCase().replace(/\s+/g, "-")}.json`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function resetFilters() {
    setTab("all");
    setGenre("all");
    setPlatform("all");
    setStudio("all");
    setActiveBrandKey(null);
    setSort("default");
    setQuery("");
    setVisible(PAGE_SIZE);
  }

  function openBrowse() {
    setView("browse");
    setNavKey("home");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** « Tout voir » des sagas : l'explorateur, onglet Sagas (pas l'ancienne page). */
  function openSagaBrowse() {
    resetFilters();
    setTab("saga");
    openBrowse();
  }

  /** Le logo et « Accueil » repartent de zéro : accueil, sans filtre, sans recherche. */
  function goHome() {
    resetFilters();
    setManual(null);
    setResume(null);
    setView("home");
    setNavKey("home");
    if (window.location.hash) {
      history.pushState("", document.title, `${window.location.pathname}${window.location.search}`);
    }
    setRoute({ name: "home" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Télécommande : « Retour » sort de l'explorateur, des sagas ou du compte
  // vers l'accueil avant de quitter l'appli (voir lib/tv).
  useEffect(() => {
    if (!isTv()) return;
    setAppBack(() => {
      if (view === "browse" || route.name === "sagas" || route.name === "account") {
        goHome();
        return true;
      }
      return false;
    });
    return () => setAppBack(null);
  });

  function onNav(key: NavKey) {
    if (key === "home") {
      goHome();
      return;
    }
    resetFilters();
    setNavKey(key);
    if (view === "browse") {
      setView("home");
      pendingSection.current = SECTION_OF[key];
      return;
    }
    setView("home");
    pendingSection.current = SECTION_OF[key];
    // La page est déjà là : on peut défiler tout de suite.
    const id = SECTION_OF[key];
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  /** La recherche bascule dans l'explorateur dès le premier caractère. */
  function onQuery(value: string) {
    setQuery(value);
    if (value.trim()) {
      setView("browse");
      setNavKey("home");
    }
  }

  /**
   * Une tuile du bandeau : Disney/Netflix/Canal/Apple filtrent sur la chaîne,
   * Marvel/DC sur le studio, Pixar sur l'animation Disney, Star Wars ouvre les
   * sagas du même nom.
   */
  function pickBrand(key: string) {
    const same = activeBrandKey === key;
    setActiveBrandKey(same ? null : key);
    setStudio("all");
    setPlatform("all");
    setGenre("all");
    setTab("all");
    setQuery("");

    if (same) {
      openBrowse();
      return;
    }
    if (key === "marvel" || key === "dc") {
      setStudio(key as StudioKey);
      openBrowse();
      return;
    }
    if (key === "pixar") {
      setPlatform("disney");
      setGenre("animation");
      setTab("film");
      openBrowse();
      return;
    }
    if (key === "starwars") {
      openSagaBrowse();
      setQuery("Star Wars");
      return;
    }
    setPlatform(key as PlatformKey);
    openBrowse();
  }

  const catalogCount = catalog.length.toLocaleString("fr-FR");

  return (
    <div className="mx-app">
      <Navbar
        query={query}
        onQuery={onQuery}
        active={navKey}
        onNav={onNav}
        watchlist={library.watchlist}
        profileName={profile?.name ?? null}
        onOpenItem={openLibraryItem}
        onRemoveItem={(item) => toggleWatch(item)}
        onAccount={() => {
          window.location.hash = "/compte";
        }}
        onSignIn={() => setAuthOpen(true)}
        onSearchFocus={() => {
          setNavKey("home");
          setView("browse");
        }}
      />

      {page.name === "sagas" && route.name !== "title" ? (
        <SagasPage
          sagas={sagas}
          failed={sagasFailed}
          openId={page.id}
          onOpenSaga={(id) => {
            window.location.hash = id ? `/sagas/${id}` : "/sagas";
            window.scrollTo({ top: 0 });
          }}
          onOpen={openTitle}
          wantedIds={wantedIds}
          onToggleWatch={(title) => toggleWatch(snapshotOf(title))}
          query={query}
        />
      ) : route.name === "account" ? (
        <AccountPage
          profile={profile}
          library={library}
          onOpenTitle={openLibraryItem}
          onToggleWatch={(item) => toggleWatch(item)}
          onToggleDone={toggleDone}
          onRemoveHistory={(id) => profile && setLibrary(removeHistory(profile.id, id))}
          onClearHistory={() => profile && setLibrary(clearHistory(profile.id))}
          onExport={exportLibrary}
          onSignOut={handleSignOut}
          onConnect={() => setAuthOpen(true)}
        />
      ) : view === "browse" ? (
        <BrowseView
          query={query}
          tab={tab}
          onTab={(next) => {
            setTab(next);
            setQuery("");
          }}
          genre={genre}
          onGenre={(next) => setGenre(next)}
          genreOptions={genreOptions}
          sort={sort}
          onSort={(next) => setSort(next)}
          scope={scope}
          onClearScope={() => {
            setPlatform("all");
            setStudio("all");
          }}
          items={results.slice(0, visible)}
          total={results.length}
          visible={visible}
          onMore={() => setVisible((value) => value + PAGE_SIZE)}
          onOpen={openTitle}
          wantedIds={wantedIds}
          onToggleWatch={(title) => toggleWatch(snapshotOf(title))}
          sagas={sagas}
          onOpenSaga={(id) => {
            window.location.hash = `/sagas/${id}`;
            window.scrollTo({ top: 0 });
          }}
          onBack={goHome}
          loading={loading}
        />
      ) : (
        <>
          <Hero items={featured} onPlay={openTitle} onInfo={openTitle} />

          <main className="mx-main">
            <BrandsStrip tiles={brandTiles} active={activeBrandKey} onPick={pickBrand} />

            {resumable.length ? (
              <ResumeRail
                items={resumable}
                onResume={resumeFrom}
                onDismiss={(id) => setLibrary(removeHistory(libId, id))}
              />
            ) : null}

            {rows ? (
              <>
                <Rail
                  id="section-trending"
                  head="Tendances du moment"
                  subtitle="Les titres les plus populaires"
                  icon={<TrendingUp size={16} />}
                  items={rows.trending}
                  onOpen={openTitle}
                  wantedIds={wantedIds}
                  onToggleWatch={(title) => toggleWatch(snapshotOf(title))}
                />

                <TopRail
                  id="section-top10-series"
                  head="Top 10 séries"
                  subtitle="Les séries à voir en ce moment"
                  items={rows.topSeries}
                  onOpen={openTitle}
                />

                <Showcase
                  id="section-series"
                  head="Meilleures séries du moment"
                  kicker="Sélection de la rédaction"
                  badge="Série en vedette"
                  featured={rows.series[0]}
                  items={rows.series}
                  series
                  onOpen={openTitle}
                  wantedIds={wantedIds}
                  onToggleWatch={(title) => toggleWatch(snapshotOf(title))}
                  onSeeAll={() => {
                    setTab("serie");
                    openBrowse();
                  }}
                />

                <TopRail
                  id="section-top10-movies"
                  head="Top 10 films"
                  subtitle={`Les mieux notés · ${CURRENT_YEAR}`}
                  items={rows.topMovies}
                  onOpen={openTitle}
                />

                <Showcase
                  id="section-movies"
                  head="Meilleurs films"
                  kicker="Les notes les plus hautes"
                  badge="Film en vedette"
                  featured={rows.movies[0]}
                  items={rows.movies}
                  onOpen={openTitle}
                  wantedIds={wantedIds}
                  onToggleWatch={(title) => toggleWatch(snapshotOf(title))}
                  onSeeAll={() => {
                    setTab("film");
                    openBrowse();
                  }}
                />

                {rows.turc.length ? (
                  <Rail
                    id="section-turc"
                    head="Films & séries turcs"
                    subtitle="Les dizi et films turcs les plus regardés"
                    items={rows.turc}
                    onOpen={openTitle}
                    wantedIds={wantedIds}
                    onToggleWatch={(title) => toggleWatch(snapshotOf(title))}
                    onSeeAll={() => {
                      resetFilters();
                      setGenre("turc");
                      openBrowse();
                    }}
                  />
                ) : null}

                <SagaRail
                  id="section-sagas"
                  sagas={sagas ?? []}
                  onOpenSaga={(id) => {
                    window.location.hash = `/sagas/${id}`;
                    window.scrollTo({ top: 0 });
                  }}
                  onSeeAll={openSagaBrowse}
                />
              </>
            ) : (
              <>
                <Rail
                  head="Tendances du moment"
                  icon={<TrendingUp size={16} />}
                  items={[]}
                  loading
                  onOpen={openTitle}
                  wantedIds={wantedIds}
                  onToggleWatch={() => undefined}
                />
                <Rail
                  head="Films"
                  icon={<Film size={16} />}
                  items={[]}
                  loading
                  onOpen={openTitle}
                  wantedIds={wantedIds}
                  onToggleWatch={() => undefined}
                />
                <Rail
                  head="Séries"
                  icon={<Tv size={16} />}
                  items={[]}
                  loading
                  onOpen={openTitle}
                  wantedIds={wantedIds}
                  onToggleWatch={() => undefined}
                />
              </>
            )}

            {query && results.length === 0 && numeric && !numericHit ? (
              <section className="mx-section">
                <DirectLookup id={Number(query.trim())} onPlay={(subject) => setManual(subject)} />
              </section>
            ) : null}

            <footer className="mx-footer">
              <div className="mx-footer__thanks">
                <h2>
                  <Sparkles size={16} /> Merci aux bêta-testeurs
                </h2>
                <p>
                  Les tout premiers à avoir essayé MetalFlix, à signaler les bugs et à aider à les régler — une bonne
                  partie de ce qui marche aujourd&apos;hui vient de leurs retours.
                </p>
                <ul>
                  <li>Hyska</li>
                  <li>Volrod</li>
                  <li>Hansoleil</li>
                  <li>Laura</li>
                </ul>
              </div>
              <div className="mx-footer__cols">
                <p>
                  <Flame size={14} /> {catalogCount} films, séries et animes jouables directement dans le lecteur — pas
                  d&apos;inscription, pas de clé à fournir.
                </p>
                <p>
                  Le compte, l&apos;historique et la liste restent dans ce navigateur : rien n&apos;est envoyé ailleurs.
                </p>
                <div className="mx-footer__actions">
                  <InstallButton />
                  <button
                    type="button"
                    className="mx-row__more"
                    onClick={() => window.dispatchEvent(new Event("metalflix:update-open"))}
                  >
                    Nouveautés du site
                  </button>
                </div>
              </div>
            </footer>
          </main>
        </>
      )}

      {openSubject ? (
        <PlayerModal
          key={openSubject.id}
          subject={openSubject}
          initial={resume?.id === openSubject.id ? resume : undefined}
          onClose={closePlayer}
          wanted={wantedIds.has(openSubject.id)}
          done={openDone}
          onToggleDone={() => toggleDone(openSubject.id)}
          onToggleWatch={(subject) =>
            toggleWatch({
              id: subject.id,
              title: subject.title,
              poster: subject.poster ?? null,
              year: subject.year ?? null,
              type: subject.type,
              category: subject.category ?? (subject.type === "movie" ? "film" : "serie"),
            })
          }
          onWatched={onWatched}
          onProgress={handleProgress}
        />
      ) : null}

      {authOpen ? <AccountModal onClose={() => setAuthOpen(false)} onAuthenticated={handleAuthenticated} /> : null}

      <UpdateNotice />
    </div>
  );
}
