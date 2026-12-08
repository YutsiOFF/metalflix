import { Bookmark, BookmarkCheck, Play } from "lucide-react";
import type { KeyboardEvent } from "react";
import { topNote, type Title } from "../lib/catalog";
import { kindLabel } from "../selectors";
import { useTilt } from "./useTilt";

interface PosterCardProps {
  item: Title;
  onOpen: (item: Title) => void;
  wanted?: boolean;
  onToggleWatch?: (item: Title) => void;
  /** Signale l'affiche survolée (Saga / vitrine) puis `null` à la sortie. */
  onHover?: (item: Title | null) => void;
}

/**
 * Carte affiche de la nouvelle grille : pastille « M », note, et au survol le
 * titre, le type et les deux boutons ronds (lecture, ma liste). La carte
 * entière ouvre le lecteur.
 */
export default function PosterCard({ item, onOpen, wanted = false, onToggleWatch, onHover }: PosterCardProps) {
  const note = topNote(item.id);
  const tiltRef = useTilt<HTMLDivElement>(4.2, 1.04, 8);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(item);
    }
  }

  return (
    <div
      ref={tiltRef}
      className="mx-card"
      role="button"
      tabIndex={0}
      aria-label={`Ouvrir ${item.title}`}
      onClick={() => onOpen(item)}
      onKeyDown={onKeyDown}
      onMouseEnter={onHover ? () => onHover(item) : undefined}
      onMouseLeave={onHover ? () => onHover(null) : undefined}
      onFocus={onHover ? () => onHover(item) : undefined}
      onBlur={onHover ? () => onHover(null) : undefined}
    >
      <div className="mx-card__poster">
        {item.poster ? (
          <img src={item.poster} alt={`Affiche de ${item.title}`} loading="lazy" decoding="async" />
        ) : (
          <span className="mx-card__empty" aria-hidden="true" />
        )}

        <span className="mx-card__m" aria-hidden="true">
          M
        </span>
        {note != null ? <span className="mx-card__note">{note.toFixed(1).replace(".", ",")}</span> : null}

        <span className="mx-card__glare" aria-hidden="true" />

        <div className="mx-card__overlay">
          <h3 className="mx-card__title">{item.title}</h3>
          <p className="mx-card__meta">
            {kindLabel(item)}
            {item.year ? ` · ${item.year}` : ""}
          </p>
          <div className="mx-card__btns">
            <button
              type="button"
              className="mx-mini mx-mini--play"
              aria-label={`Lire ${item.title}`}
              onClick={(event) => {
                event.stopPropagation();
                onOpen(item);
              }}
            >
              <Play size={15} strokeWidth={0} fill="currentColor" />
            </button>
            {onToggleWatch ? (
              <button
                type="button"
                className={`mx-mini${wanted ? " is-on" : ""}`}
                aria-pressed={wanted}
                aria-label={wanted ? `Retirer ${item.title} de ma liste` : `Ajouter ${item.title} à ma liste`}
                title={wanted ? "Dans ma liste" : "Ajouter à ma liste"}
                onClick={(event) => {
                  event.stopPropagation();
                  onToggleWatch(item);
                }}
              >
                {wanted ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
