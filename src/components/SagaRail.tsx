import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Layers } from "lucide-react";
import { loadBackdrops } from "../lib/artwork";
import type { Saga } from "../lib/sagas";
import SagaCard from "./SagaCard";
import { useReveal } from "./useReveal";
import { useRowScroll } from "./useRowScroll";

interface SagaRailProps {
  id?: string;
  sagas: Saga[];
  onOpenSaga: (id: string) => void;
  onSeeAll?: () => void;
}

/** Une vignette par saga, prise sur l'affiche large de son premier film. */
const MAX_STILLS = 14;

/**
 * « Sagas & collections » : cartes 16:9 avec pastille, nom de la saga et
 * nombre de films. Les sagas viennent de lib/sagas (Wikidata, mis en cache) et
 * sont recoupées avec le catalogue local.
 */
export default function SagaRail({ id, sagas, onOpenSaga, onSeeAll }: SagaRailProps) {
  const [stills, setStills] = useState<Record<string, string>>({});
  const { ref, edges, page, onScroll } = useRowScroll<HTMLDivElement>();
  const { ref: sectionRef, seen } = useReveal<HTMLElement>();
  const shown = sagas.slice(0, 24);

  useEffect(() => {
    if (!shown.length) return;
    let alive = true;
    const ids = shown
      .slice(0, MAX_STILLS)
      .map((saga) => saga.films[0]?.id)
      .filter((value): value is number => typeof value === "number");
    loadBackdrops(ids).then((map) => {
      if (alive) setStills(map);
    });
    return () => {
      alive = false;
    };
    // shown est dérivé de sagas : la longueur suffit comme clé.
  }, [sagas.length]);

  if (!shown.length) return null;

  return (
    <section id={id} ref={sectionRef} className={`mx-row${seen ? " is-in" : ""}`} aria-label="Sagas et collections">
      <div className="mx-row__head">
        <div className="mx-row__titlegroup">
          <h2 className="mx-row__title">
            <span className="mx-row__icon">
              <Layers size={16} />
            </span>
            Sagas &amp; collections
          </h2>
          {onSeeAll ? (
            <button type="button" className="mx-row__more" onClick={onSeeAll}>
              Tout voir
              <ChevronRight size={14} strokeWidth={2.6} />
            </button>
          ) : null}
        </div>
        <span className="mx-row__sub">Tous les films d&apos;une même histoire</span>
      </div>

      <div className="mx-row__frame">
        <button
          type="button"
          className="mx-row__arrow mx-row__arrow--prev"
          hidden={!edges.prev}
          onClick={() => page(-1)}
          aria-label="Faire défiler les sagas vers la gauche"
        >
          <ChevronLeft size={26} strokeWidth={2.4} />
        </button>

        <div className="mx-sagas" ref={ref} onScroll={onScroll}>
          {shown.map((saga) => (
            <SagaCard key={saga.id} saga={saga} still={stills[String(saga.films[0]?.id)]} onOpen={onOpenSaga} />
          ))}
        </div>

        <button
          type="button"
          className="mx-row__arrow mx-row__arrow--next"
          hidden={!edges.next}
          onClick={() => page(1)}
          aria-label="Faire défiler les sagas vers la droite"
        >
          <ChevronRight size={26} strokeWidth={2.4} />
        </button>
      </div>
    </section>
  );
}
