import { ChevronLeft, ChevronRight } from "lucide-react";
import type { Title } from "../lib/catalog";
import { kindLabel } from "../selectors";
import { useReveal } from "./useReveal";
import { useRowScroll } from "./useRowScroll";
import { useTilt } from "./useTilt";

interface TopRailProps {
  id?: string;
  head: string;
  subtitle?: string;
  items: Title[];
  loading?: boolean;
  onOpen: (item: Title) => void;
  onSeeAll?: () => void;
}

interface Top10ItemProps {
  item: Title;
  position: number;
  onOpen: (item: Title) => void;
}

/** Une place du classement : le chiffre géant, l'affiche, et l'inclinaison 3D. */
function Top10Item({ item, position, onOpen }: Top10ItemProps) {
  const ref = useTilt<HTMLLIElement>(3.8, 1.04, 8);

  return (
    <li className="mx-top10__item" ref={ref}>
      <span className="mx-top10__num" aria-hidden="true">
        {position + 1}
      </span>
      <button
        type="button"
        className="mx-top10__card"
        onClick={() => onOpen(item)}
        aria-label={`Ouvrir ${item.title}${item.year ? ` (${item.year})` : ""}`}
      >
        {item.poster ? (
          <img src={item.poster} alt={`Affiche de ${item.title}`} loading="lazy" decoding="async" />
        ) : (
          <span className="mx-card__empty" aria-hidden="true" />
        )}
        <span className="mx-card__glare" aria-hidden="true" />
        <span className="mx-card__overlay">
          <strong className="mx-card__title">{item.title}</strong>
          <small className="mx-card__meta">
            {kindLabel(item)}
            {item.year ? ` · ${item.year}` : ""}
          </small>
        </span>
      </button>
    </li>
  );
}

/**
 * « Top 10 » : les chiffres géants derrière chaque affiche, dans une rangée
 * qui défile. Le classement vient du catalogue local (top.json pour les films,
 * lib/catalog pour les séries), jamais d'un appel TMDB depuis la page.
 */
export default function TopRail({ id, head, subtitle, items, loading = false, onOpen, onSeeAll }: TopRailProps) {
  const { ref, edges, page, onScroll } = useRowScroll<HTMLOListElement>();
  const { ref: sectionRef, seen } = useReveal<HTMLElement>();

  if (!loading && !items.length) return null;

  return (
    <section id={id} ref={sectionRef} className={`mx-row mx-row--top10${seen ? " is-in" : ""}`} aria-label={head}>
      <div className="mx-row__head">
        <div className="mx-row__titlegroup">
          <h2 className="mx-row__title">{head}</h2>
          {subtitle ? <span className="mx-row__sub">{subtitle}</span> : null}
        </div>
        {onSeeAll ? (
          <button type="button" className="mx-row__more" onClick={onSeeAll}>
            Tout voir
            <ChevronRight size={14} strokeWidth={2.6} />
          </button>
        ) : null}
      </div>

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

        <ol className="mx-top10" ref={ref} onScroll={onScroll}>
          {loading
            ? Array.from({ length: 6 }, (_, index) => <li className="mx-skeleton mx-skeleton--top10" key={index} />)
            : items.map((item, position) => (
                <Top10Item key={item.id} item={item} position={position} onOpen={onOpen} />
              ))}
        </ol>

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
