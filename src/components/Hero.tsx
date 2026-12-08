import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type TouchEvent } from "react";
import { Info, Play } from "lucide-react";
import { GENRE_LABEL, type Title } from "../lib/catalog";
import { loadBackdrops } from "../lib/artwork";
import { loadSynopses } from "../lib/synopsis";
import { kindLabel, matchScore } from "../selectors";

interface HeroProps {
  items: Title[];
  onPlay: (item: Title) => void;
  onInfo: (item: Title) => void;
}

const ROTATE_MS = 9000;

/** Moviez ne stocke que des affiches w500 : l'original est le fichier net. */
const fullPoster = (url: string) => url.replace("/w500/", "/original/");
/** Le fond du hero est large : on demande la taille qui va bien. */
const wide = (url: string) => url.replace(/\/t\/p\/(?:original|w\d+)\//, "/t/p/w1280/");

/**
 * Hero « mode fondu » : deux couches de fond qui se croisent (opacité 1,4 s),
 * vignettage en trois dégradés, badge, méta, résumé sur trois lignes, boutons
 * Lecture / Plus d'infos et pastilles de progression en bas à droite.
 */
export default function Hero({ items, onPlay, onInfo }: HeroProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [backdrops, setBackdrops] = useState<Record<string, string>>({});
  const [synopses, setSynopses] = useState<Record<number, string>>({});
  const count = items.length;

  const first = items[0];
  const [slots, setSlots] = useState<[string, string]>(() => [first?.poster ? fullPoster(first.poster) : "", ""]);
  const slotsRef = useRef(slots);
  slotsRef.current = slots;

  useEffect(() => {
    if (index >= count) setIndex(0);
  }, [count, index]);

  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  useEffect(() => {
    const onVisibility = () => setHidden(document.hidden);
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, []);

  // Rotation : un minuteur par titre, remis à zéro quand on change de titre.
  useEffect(() => {
    if (paused || hidden || count < 2) return;
    const timer = window.setTimeout(() => setIndex((value) => (value + 1) % count), ROTATE_MS);
    return () => window.clearTimeout(timer);
  }, [count, hidden, index, paused]);

  /**
   * Glisser le doigt sur l'image : vers la gauche = suivant, vers la droite =
   * précédent. Seul un geste nettement horizontal compte, le défilement de la
   * page vers le bas reste normal.
   */
  const swipe = useRef<{ x: number; y: number; t: number } | null>(null);
  function onTouchStart(event: TouchEvent<HTMLElement>) {
    if (event.touches.length !== 1) {
      swipe.current = null;
      return;
    }
    const touch = event.touches[0];
    swipe.current = { x: touch.clientX, y: touch.clientY, t: Date.now() };
  }
  function onTouchEnd(event: TouchEvent<HTMLElement>) {
    const start = swipe.current;
    swipe.current = null;
    if (!start || count < 2) return;
    const touch = event.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    const fast = Date.now() - start.t < 300;
    if (Math.abs(dx) < (fast ? 30 : 50) || Math.abs(dx) < Math.abs(dy) * 1.2) return;
    setIndex((value) => (value + (dx < 0 ? 1 : -1) + count) % count);
  }
  // Le survol ne met en pause qu'avec une vraie souris : sur téléphone, un
  // appui déclenche mouseenter sans jamais de mouseleave et figeait le carrousel.
  const hoverOn = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") setPaused(true);
  };
  const hoverOff = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") setPaused(false);
  };

  // Les fonds 16:9 viennent de la page visionneuse du proxy (artwork.ts) ;
  // l'affiche sert de repli quand un titre n'en a pas.
  useEffect(() => {
    if (!items.length) return;
    let alive = true;
    const films = items.filter((entry) => entry.type !== "series").map((entry) => entry.id);
    const shows = items.filter((entry) => entry.type === "series").map((entry) => entry.id);
    Promise.all([loadBackdrops(films), loadBackdrops(shows, true)]).then(([a, b]) => {
      if (alive) setBackdrops({ ...a, ...b });
    });
    loadSynopses(items.map((entry) => ({ id: entry.id, series: entry.type === "series" }))).then((map) => {
      if (alive) setSynopses(map);
    });
    return () => {
      alive = false;
    };
  }, [items]);

  // Chaque titre occupe l'une des deux couches : l'autre garde l'image
  // précédente pour que le fondu ait toujours quelque chose à recouvrir.
  useEffect(() => {
    const item = items[index];
    if (!item) return;
    const url = backdrops[String(item.id)] || (item.poster ? fullPoster(item.poster) : "");
    if (!url) return;
    const slot = index % 2;
    setSlots((previous) => {
      if (previous[slot] === url) return previous;
      return slot === 0 ? [url, previous[1]] : [previous[0], url];
    });
  }, [backdrops, index, items]);

  const item = items[index] ?? items[0];
  if (!item) return null;

  const activeSlot = index % 2;
  const score = matchScore(item);
  const synopsis = synopses[item.id];
  const badge =
    item.category === "anime" ? "ANIME À LA UNE" : item.type === "series" ? "SÉRIE À LA UNE" : "FILM À LA UNE";

  return (
    <section
      className="mx-hero"
      aria-roledescription="carrousel"
      aria-label="À la une"
      onPointerEnter={hoverOn}
      onPointerLeave={hoverOff}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
      onTouchCancel={() => (swipe.current = null)}
    >
      <div
        className={`mx-hero__layer${activeSlot === 0 ? " is-active" : ""}`}
        style={slots[0] ? { backgroundImage: `url("${wide(slots[0])}")` } : undefined}
        aria-hidden="true"
      />
      <div
        className={`mx-hero__layer${activeSlot === 1 ? " is-active" : ""}`}
        style={slots[1] ? { backgroundImage: `url("${wide(slots[1])}")` } : undefined}
        aria-hidden="true"
      />
      <div className="mx-hero__veil" aria-hidden="true" />

      <div className="mx-hero__content" key={item.id}>
        <span className="mx-hero__badge">
          <b className="mx-m" aria-hidden="true">
            M
          </b>
          {badge}
        </span>

        <h1 className="mx-hero__title">{item.title}</h1>

        <div className="mx-hero__meta">
          {score != null ? <span className="mx-match">{score} % recommandé</span> : null}
          <span>{item.year || "—"}</span>
          <span className="mx-age">HD</span>
          {item.genres.length ? (
            <span className="mx-hero__genres">
              {item.genres.slice(0, 2).map((key) => GENRE_LABEL[key]).join(" · ")}
            </span>
          ) : (
            <span className="mx-hero__genres">{kindLabel(item)}</span>
          )}
        </div>

        {synopsis ? <p className="mx-hero__overview">{synopsis}</p> : null}

        <div className="mx-hero__actions">
          <button type="button" className="mx-btn-play" onClick={() => onPlay(item)}>
            <Play size={18} strokeWidth={0} fill="currentColor" /> Lecture
          </button>
          <button type="button" className="mx-btn-info" onClick={() => onInfo(item)}>
            <Info size={18} strokeWidth={2.2} /> Plus d&apos;infos
          </button>
        </div>
      </div>

      {count > 1 ? (
        <div className="mx-hero__dots" aria-label="Titres à la une">
          {items.map((entry, position) => (
            <button
              key={entry.id}
              type="button"
              className={`mx-dot${position === index ? " is-active" : ""}`}
              aria-label={`Voir ${entry.title}`}
              aria-current={position === index ? "true" : undefined}
              onClick={() => setIndex(position)}
            >
              <span
                className="mx-dot__fill"
                style={{
                  animationDuration: `${ROTATE_MS}ms`,
                  animationPlayState: paused || hidden ? "paused" : "running",
                }}
              />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}
