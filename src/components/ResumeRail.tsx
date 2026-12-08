import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Play, X } from "lucide-react";
import type { Category } from "../lib/catalog";
import type { HistoryEntry } from "../lib/library";
import { loadBackdrops } from "../lib/artwork";
import { useReveal } from "./useReveal";
import { useRowScroll } from "./useRowScroll";
import { useTilt } from "./useTilt";

interface ResumeRailProps {
  items: HistoryEntry[];
  onResume: (entry: HistoryEntry) => void;
  onDismiss: (id: number) => void;
}

const KIND: Record<Category, string> = { film: "FILM", serie: "SÉRIE", anime: "ANIME" };

interface ContinueCardProps {
  entry: HistoryEntry;
  still: string;
  onResume: (entry: HistoryEntry) => void;
  onDismiss: (id: number) => void;
}

/** Une carte « en cours » : 16:9, lecture au centre, position, croix. */
function ContinueCard({ entry, still, onResume, onDismiss }: ContinueCardProps) {
  const ref = useTilt<HTMLElement>(3.8, 1.035, 8);
  const where = entry.season ? `S${entry.season} · Épisode ${entry.episode ?? 1}` : `Film · ${entry.year ?? "—"}`;
  const percent = Math.round((entry.progress ?? 0) * 100);

  return (
    <article className="mx-cont__card" ref={ref}>
      <button
        type="button"
        className="mx-cont__open"
        onClick={() => onResume(entry)}
        aria-label={`Reprendre ${entry.title} — ${where}`}
      >
        <span className="mx-cont__thumb">
          {still ? <img src={still} alt="" loading="lazy" decoding="async" /> : <span className="mx-card__empty" />}
          <span className="mx-card__glare" aria-hidden="true" />
          <span className={`mx-cont__kind mx-cont__kind--${entry.category}`}>{KIND[entry.category]}</span>
          <span className="mx-cont__play" aria-hidden="true">
            <Play size={18} strokeWidth={0} fill="currentColor" />
          </span>
        </span>
        <span className="mx-cont__info">
          <span className="mx-cont__track">
            {percent > 0 ? <span className="mx-cont__fill" style={{ width: `${percent}%` }} /> : null}
          </span>
          <strong className="mx-cont__title">{entry.title}</strong>
          <span className="mx-cont__meta">
            <span>{where}</span>
            <span>{percent > 0 ? `${percent} %` : "Non commencé"}</span>
          </span>
        </span>
      </button>

      <button
        type="button"
        className="mx-cont__remove"
        aria-label={`Retirer ${entry.title} de la liste`}
        title="Ne plus proposer"
        onClick={() => onDismiss(entry.id)}
      >
        <X size={14} strokeWidth={2.6} />
      </button>
    </article>
  );
}

/**
 * « Reprendre la lecture » : cartes 16:9, bouton lecture au centre, position
 * d'arrêt et croix pour retirer le titre de la liste.
 */
export default function ResumeRail({ items, onResume, onDismiss }: ResumeRailProps) {
  const [stills, setStills] = useState<Record<string, string>>({});
  const { ref, edges, page, onScroll } = useRowScroll<HTMLDivElement>();
  const { ref: sectionRef, seen } = useReveal<HTMLElement>();

  useEffect(() => {
    if (!items.length) return;
    let alive = true;
    const films = items.filter((entry) => entry.type !== "series").map((entry) => entry.id);
    const shows = items.filter((entry) => entry.type === "series").map((entry) => entry.id);
    Promise.all([loadBackdrops(films), loadBackdrops(shows, true)]).then(([a, b]) => {
      if (alive) setStills({ ...a, ...b });
    });
    return () => {
      alive = false;
    };
  }, [items]);

  if (!items.length) return null;

  return (
    <section
      id="section-continue"
      ref={sectionRef}
      className={`mx-row${seen ? " is-in" : ""}`}
      aria-label="Reprendre la lecture"
    >
      <div className="mx-row__head">
        <div className="mx-row__titlegroup">
          <h2 className="mx-row__title">
            <span className="mx-row__icon">
              <Play size={16} strokeWidth={0} fill="currentColor" />
            </span>
            Reprendre la lecture
          </h2>
          <span className="mx-row__sub">Vos titres en cours</span>
        </div>
      </div>

      <div className="mx-row__frame">
        <button
          type="button"
          className="mx-row__arrow mx-row__arrow--prev"
          hidden={!edges.prev}
          onClick={() => page(-1)}
          aria-label="Faire défiler vers la gauche"
        >
          <ChevronLeft size={26} strokeWidth={2.4} />
        </button>

        <div className="mx-cont" ref={ref} onScroll={onScroll}>
          {items.map((entry) => (
            <ContinueCard
              key={entry.id}
              entry={entry}
              still={stills[String(entry.id)] || entry.poster || ""}
              onResume={onResume}
              onDismiss={onDismiss}
            />
          ))}
        </div>

        <button
          type="button"
          className="mx-row__arrow mx-row__arrow--next"
          hidden={!edges.next}
          onClick={() => page(1)}
          aria-label="Faire défiler vers la droite"
        >
          <ChevronRight size={26} strokeWidth={2.4} />
        </button>
      </div>
    </section>
  );
}
