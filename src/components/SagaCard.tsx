import type { KeyboardEvent } from "react";
import type { Saga } from "../lib/sagas";
import { useTilt } from "./useTilt";

interface SagaCardProps {
  saga: Saga;
  /** Affiche large du premier film, quand elle est connue. */
  still?: string;
  onOpen: (id: string) => void;
}

/**
 * Carte saga : vignette 16:9, pastille, nom et nombre de films. Elle s'incline
 * au survol comme les affiches (3,8° — un peu moins, la carte est plus large).
 */
export default function SagaCard({ saga, still, onOpen }: SagaCardProps) {
  const ref = useTilt<HTMLElement>(3.8, 1.035, 8);
  const image = still || saga.films[0]?.poster || "";

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(saga.id);
    }
  }

  return (
    <article
      ref={ref}
      className="mx-saga-card"
      role="button"
      tabIndex={0}
      aria-label={`Ouvrir la saga ${saga.name}`}
      onClick={() => onOpen(saga.id)}
      onKeyDown={onKeyDown}
    >
      <span className="mx-saga-card__thumb">
        {image ? <img src={image} alt="" loading="lazy" decoding="async" /> : <span className="mx-card__empty" />}
        <span className="mx-card__glare" aria-hidden="true" />
        <span className="mx-saga-card__pill">Saga</span>
        <span className="mx-saga-card__caption">
          <strong>{saga.name}</strong>
          <small>
            {saga.films.length} film{saga.films.length > 1 ? "s" : ""}
            {saga.from ? ` · ${saga.from}${saga.to && saga.to !== saga.from ? `–${saga.to}` : ""}` : ""}
          </small>
        </span>
      </span>
    </article>
  );
}
