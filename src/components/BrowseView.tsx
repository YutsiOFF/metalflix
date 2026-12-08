import { ArrowLeft, Plus, RotateCcw } from "lucide-react";
import type { GenreKey, Title } from "../lib/catalog";
import type { Saga } from "../lib/sagas";
import { normalize } from "../lib/catalog";
import PosterCard from "./PosterCard";
import SagaCard from "./SagaCard";

export type BrowseTab = "all" | "film" | "serie" | "saga";
/** Les genres TMDB, plus « Turc » (langue originale turque, voir lib/turc). */
export type GenreFilter = GenreKey | "all" | "turc";
export type BrowseSort = "default" | "rated" | "recent" | "oldest";

const SORT_LABEL: Record<BrowseSort, string> = {
  default: "Pertinence",
  rated: "Les mieux notés",
  recent: "Plus récents",
  oldest: "Plus anciens",
};

const TAB_LABEL: Record<BrowseTab, string> = {
  all: "Tout",
  film: "Films",
  serie: "Séries",
  saga: "Sagas",
};

interface GenreOption {
  value: GenreFilter;
  label: string;
  count: number;
}

interface BrowseViewProps {
  query: string;
  tab: BrowseTab;
  onTab: (tab: BrowseTab) => void;
  genre: GenreFilter;
  onGenre: (genre: GenreFilter) => void;
  genreOptions: GenreOption[];
  sort: BrowseSort;
  onSort: (sort: BrowseSort) => void;
  /** Filtre hors genres (chaîne ou studio) et son libellé. */
  scope: string | null;
  onClearScope: () => void;
  items: Title[];
  total: number;
  visible: number;
  onMore: () => void;
  onOpen: (item: Title) => void;
  wantedIds: Set<number>;
  onToggleWatch: (item: Title) => void;
  sagas: Saga[] | null;
  onOpenSaga: (id: string) => void;
  onBack: () => void;
  loading?: boolean;
}

/**
 * Explorateur : genres à gauche, onglets Tout / Films / Séries / Sagas, tri,
 * grille paginée et « Afficher plus de titres ». La recherche de la barre
 * arrive dans le même écran.
 */
export default function BrowseView({
  query,
  tab,
  onTab,
  genre,
  onGenre,
  genreOptions,
  sort,
  onSort,
  scope,
  onClearScope,
  items,
  total,
  visible,
  onMore,
  onOpen,
  wantedIds,
  onToggleWatch,
  sagas,
  onOpenSaga,
  onBack,
  loading = false,
}: BrowseViewProps) {
  const q = normalize(query.trim());
  const sagaHits = tab === "saga" ? (sagas ?? []).filter((saga) => !q || normalize(saga.name).includes(q)) : [];
  const shownSagas = sagaHits.slice(0, visible);
  const count = tab === "saga" ? sagaHits.length : total;

  const heading = q
    ? `Résultats pour « ${query.trim()} »`
    : tab === "saga"
      ? "Sagas & collections"
      : genre !== "all"
        ? genreOptions.find((option) => option.value === genre)?.label ?? "Catalogue"
        : tab === "film"
          ? "Films"
          : tab === "serie"
            ? "Séries"
            : "Catalogue MetalFlix";

  const subheading = loading
    ? "Chargement du catalogue…"
    : `${count.toLocaleString("fr-FR")} ${tab === "saga" ? `saga${count > 1 ? "s" : ""}` : `titre${count > 1 ? "s" : ""}`}${
        genre !== "all" ? ` · ${genreOptions.find((option) => option.value === genre)?.label ?? genre}` : ""
      }${scope ? ` · ${scope}` : ""}`;

  const filtering = genre !== "all" || Boolean(scope) || Boolean(q);

  return (
    <div className="mx-browse">
      <aside className="mx-browse__side">
        <button type="button" className="mx-back" onClick={onBack}>
          <ArrowLeft size={16} strokeWidth={2.4} />
          Retour à l&apos;accueil
        </button>

        <div className="mx-tabs" role="tablist" aria-label="Catégories">
          {(Object.keys(TAB_LABEL) as BrowseTab[]).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={`mx-tab${tab === key ? " is-active" : ""}`}
              onClick={() => onTab(key)}
            >
              {TAB_LABEL[key]}
            </button>
          ))}
        </div>

        <p className="mx-side__label">Genres</p>
        <ul className="mx-genres">
          {genreOptions.map((option) => (
            <li key={option.value}>
              <button
                type="button"
                className={`mx-genre${genre === option.value ? " is-active" : ""}`}
                onClick={() => onGenre(option.value)}
              >
                <span>{option.label}</span>
                <small>{option.count.toLocaleString("fr-FR")}</small>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      <div className="mx-browse__main">
        <div className="mx-browse__top">
          <div>
            <h1 className="mx-heading">{heading}</h1>
            <p className="mx-sub">{subheading}</p>
          </div>
          <div className="mx-browse__tools">
            {filtering ? (
              <button
                type="button"
                className="mx-reset"
                onClick={() => {
                  onGenre("all");
                  onClearScope();
                }}
              >
                <RotateCcw size={13} strokeWidth={2.4} />
                Réinitialiser
              </button>
            ) : null}
            <select
              className="mx-select"
              value={sort}
              onChange={(event) => onSort(event.target.value as BrowseSort)}
              aria-label="Trier les titres"
            >
              {(Object.keys(SORT_LABEL) as BrowseSort[]).map((key) => (
                <option key={key} value={key}>
                  {SORT_LABEL[key]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {tab === "saga" ? (
          loading ? (
            <div className="mx-grid">
              {Array.from({ length: 8 }, (_, index) => (
                <span className="mx-skeleton mx-skeleton--wide" key={index} />
              ))}
            </div>
          ) : shownSagas.length ? (
            <div className="mx-grid mx-grid--sagas">
              {shownSagas.map((saga) => (
                <SagaCard key={saga.id} saga={saga} onOpen={onOpenSaga} />
              ))}
            </div>
          ) : (
            <p className="mx-empty">Aucune saga ne correspond pour l&apos;instant.</p>
          )
        ) : loading ? (
          <div className="mx-grid">
            {Array.from({ length: 12 }, (_, index) => (
              <span className="mx-skeleton" key={index} />
            ))}
          </div>
        ) : items.length ? (
          <div className="mx-grid">
            {items.map((item) => (
              <PosterCard
                key={item.id}
                item={item}
                onOpen={onOpen}
                wanted={wantedIds.has(item.id)}
                onToggleWatch={onToggleWatch}
              />
            ))}
          </div>
        ) : (
          <p className="mx-empty">
            Aucun titre ne correspond. Essayez un autre mot-clé, un autre genre, ou collez un identifiant de titre.
          </p>
        )}

        {!loading && visible < count ? (
          <div className="mx-loadmore">
            <button type="button" className="mx-btn-info" onClick={onMore}>
              <Plus size={17} strokeWidth={2.2} />
              Afficher plus de titres
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
