import { ArrowLeft, Library } from "lucide-react";
import type { Title } from "../lib/catalog";
import { sagaRuntime, type Saga } from "../lib/sagas";
import PosterCard from "./PosterCard";
import SagaCard from "./SagaCard";

interface SagasPageProps {
  sagas: Saga[] | null;
  failed: boolean;
  /** Open saga (from #/sagas/<id>), or null for the list. */
  openId: string | null;
  onOpenSaga: (id: string | null) => void;
  onOpen: (item: Title) => void;
  wantedIds: Set<number>;
  onToggleWatch: (item: Title) => void;
  /** The header's search box: on this page it searches the sagas. */
  query: string;
}

/** "Fast & Furious", "fast and furious", "Fást" all meet on "fast furious". */
function norm(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/**
 * Sagas whose name — or one of whose films — holds every word typed. A saga
 * found by its own name comes before one found through a film's title.
 */
function searchSagas(sagas: Saga[], query: string): Saga[] {
  const words = norm(query).split(" ").filter(Boolean);
  if (!words.length) return sagas;
  const named: Saga[] = [];
  const byFilm: Saga[] = [];
  for (const saga of sagas) {
    const name = norm(saga.name);
    if (words.every((word) => name.includes(word))) {
      named.push(saga);
      continue;
    }
    const inFilms = saga.films.some((item) => {
      const title = norm(`${item.title} ${item.alt ?? ""}`);
      return words.every((word) => title.includes(word));
    });
    if (inFilms) byFilm.push(saga);
  }
  return [...named, ...byFilm];
}

function meta(saga: Saga): string {
  const runtime = sagaRuntime(saga.minutes);
  const years = saga.from ? (saga.from === saga.to ? saga.from : `${saga.from} – ${saga.to}`) : "";
  return [`${saga.films.length} films`, years, runtime].filter(Boolean).join(" · ");
}

/**
 * « Sagas » : one card per saga, then the saga's own page with every film in
 * release order. Même habillage que l'explorateur (mx-*).
 */
export default function SagasPage({
  sagas,
  failed,
  openId,
  onOpenSaga,
  onOpen,
  wantedIds,
  onToggleWatch,
  query,
}: SagasPageProps) {
  const searching = query.trim().length > 0;
  // Typing while a saga is open goes back to the list, filtered.
  const open = !searching && openId && sagas ? sagas.find((saga) => saga.id === openId) ?? null : null;
  const shown = sagas ? searchSagas(sagas, query) : null;

  if (open) {
    return (
      <div className="mx-page">
        <button type="button" className="mx-back" onClick={() => onOpenSaga(null)}>
          <ArrowLeft size={16} strokeWidth={2.4} /> Toutes les sagas
        </button>

        <div className="mx-page__head">
          <h1>{open.name}</h1>
          <p className="mx-page__count">{meta(open)}</p>
        </div>

        <div className="mx-grid">
          {open.films.map((item) => (
            <PosterCard
              key={item.id}
              item={item}
              onOpen={onOpen}
              wanted={wantedIds.has(item.id)}
              onToggleWatch={onToggleWatch}
            />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-page">
      <div className="mx-page__head">
        <h1>
          <Library size={22} /> Sagas
        </h1>
        {sagas && shown ? (
          <p className="mx-page__count">
            {searching
              ? shown.length
                ? `${shown.length} saga${shown.length > 1 ? "s" : ""} pour « ${query.trim()} »`
                : `Aucune saga pour « ${query.trim()} »`
              : `${sagas.length} sagas disponibles, des premiers films aux derniers.`}
          </p>
        ) : null}
      </div>

      {!sagas || !shown ? (
        <p className="mx-empty">
          {failed
            ? "La liste des sagas n'a pas pu être chargée. Réessaie dans un moment."
            : "Chargement des sagas…"}
        </p>
      ) : shown.length ? (
        <div className="mx-grid mx-grid--sagas">
          {shown.map((saga) => (
            <SagaCard key={saga.id} saga={saga} onOpen={onOpenSaga} />
          ))}
        </div>
      ) : (
        <p className="mx-empty">Aucune saga ne correspond pour l&apos;instant.</p>
      )}
    </div>
  );
}
