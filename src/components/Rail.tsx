import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Title } from "../lib/catalog";
import PosterCard from "./PosterCard";
import { useRowScroll } from "./useRowScroll";

interface RailProps {
  id?: string;
  head: string;
  subtitle?: string;
  icon?: ReactNode;
  items: Title[];
  loading?: boolean;
  /** Dans une vitrine, la rangée n'affiche pas son propre titre. */
  bare?: boolean;
  onOpen: (item: Title) => void;
  wantedIds: Set<number>;
  onToggleWatch: (item: Title) => void;
  onSeeAll?: () => void;
  /** Vitrine : prévient de l'affiche survolée pour changer le fond. */
  onHoverItem?: (item: Title | null) => void;
  /** Pause l'apparition au scroll (les vitrines gèrent leur propre fond). */
  reveal?: boolean;
}

const SKELETONS = 7;

/**
 * Une rangée d'affiches : titre + action, flèches de défilement, squelettes de
 * chargement et apparition au scroll (IntersectionObserver).
 */
export default function Rail({
  id,
  head,
  subtitle,
  icon,
  items,
  loading = false,
  bare = false,
  onOpen,
  wantedIds,
  onToggleWatch,
  onSeeAll,
  onHoverItem,
  reveal = true,
}: RailProps) {
  const { ref, edges, page, onScroll } = useRowScroll<HTMLDivElement>();
  const sectionRef = useRef<HTMLElement>(null);
  const [seen, setSeen] = useState(!reveal);

  useEffect(() => {
    if (!reveal || seen) return;
    const el = sectionRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setSeen(true);
            observer.disconnect();
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.04 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [reveal, seen]);

  if (!loading && !items.length) return null;

  return (
    <section id={id} ref={sectionRef} className={`mx-row${seen ? " is-in" : ""}`} aria-label={head}>
      {!bare ? (
        <div className="mx-row__head">
          <div className="mx-row__titlegroup">
            <h2 className="mx-row__title">
              {icon ? <span className="mx-row__icon">{icon}</span> : null}
              {head}
            </h2>
            {subtitle ? <span className="mx-row__sub">{subtitle}</span> : null}
          </div>
          {onSeeAll ? (
            <button type="button" className="mx-row__more" onClick={onSeeAll}>
              Tout voir
              <ChevronRight size={14} strokeWidth={2.6} />
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mx-row__frame">
        <button
          type="button"
          className="mx-row__arrow mx-row__arrow--prev"
          hidden={!edges.prev}
          onClick={() => page(-1)}
          aria-label={`Faire défiler ${head} vers la gauche`}
        >
          <ChevronLeft size={26} strokeWidth={2.4} />
        </button>

        <div className="mx-row__track" ref={ref} onScroll={onScroll}>
          {loading
            ? Array.from({ length: SKELETONS }, (_, index) => <span className="mx-skeleton" key={index} />)
            : items.map((item) => (
                <PosterCard
                  key={item.id}
                  item={item}
                  onOpen={onOpen}
                  wanted={wantedIds.has(item.id)}
                  onToggleWatch={onToggleWatch}
                  onHover={onHoverItem}
                />
              ))}
        </div>

        <button
          type="button"
          className="mx-row__arrow mx-row__arrow--next"
          hidden={!edges.next}
          onClick={() => page(1)}
          aria-label={`Faire défiler ${head} vers la droite`}
        >
          <ChevronRight size={26} strokeWidth={2.4} />
        </button>
      </div>
    </section>
  );
}
