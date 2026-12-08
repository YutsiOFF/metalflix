import { useEffect, useRef, useState } from "react";
import { Bookmark, ChevronDown, LogIn, Play, Search, User, X } from "lucide-react";
import type { LibraryItem } from "../lib/library";

export type NavKey = "home" | "top10" | "series" | "movies" | "turc" | "sagas" | "continue";

const LINKS: { key: NavKey; label: string }[] = [
  { key: "home", label: "Accueil" },
  { key: "top10", label: "Top 10" },
  { key: "series", label: "Séries" },
  { key: "movies", label: "Films" },
  { key: "turc", label: "Turc" },
  { key: "sagas", label: "Sagas" },
  { key: "continue", label: "En cours" },
];

interface NavbarProps {
  query: string;
  onQuery: (value: string) => void;
  active: NavKey;
  onNav: (key: NavKey) => void;
  watchlist: LibraryItem[];
  profileName: string | null;
  onOpenItem: (item: LibraryItem) => void;
  onRemoveItem: (item: LibraryItem) => void;
  onAccount: () => void;
  onSignIn: () => void;
  /** Ouvre l'explorateur dès que le champ de recherche prend le focus. */
  onSearchFocus: () => void;
}

function kindOf(item: LibraryItem): string {
  if (item.category === "anime") return "Anime";
  return item.category === "serie" ? "Série" : "Film";
}

/**
 * Barre fixe : logo METAL/FLIX en Bebas Neue, liens soulignés à l'activation,
 * pastilles sur mobile, recherche arrondie qui s'élargit au focus et panneau
 * déroulant du profil avec la watchlist.
 */
export default function Navbar({
  query,
  onQuery,
  active,
  onNav,
  watchlist,
  profileName,
  onOpenItem,
  onRemoveItem,
  onAccount,
  onSignIn,
  onSearchFocus,
}: NavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <header className={`mx-nav${scrolled ? " is-scrolled" : ""}`}>
      <div className="mx-nav__row">
        <div className="mx-nav__left">
          <a
            className="mx-logo"
            href="#/"
            aria-label="MetalFlix, retour à l'accueil"
            onClick={(event) => {
              event.preventDefault();
              onNav("home");
            }}
          >
            <svg className="mx-santa mx-santa--nav" viewBox="0 0 64 64" fill="none" aria-hidden="true">
              <defs>
                <linearGradient id="mxSantaRedNav" x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop offset="0%" stopColor="#ff2e3a" />
                  <stop offset="60%" stopColor="#e50914" />
                  <stop offset="100%" stopColor="#8c030a" />
                </linearGradient>
                <linearGradient id="mxSantaFurNav" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#ffffff" />
                  <stop offset="100%" stopColor="#d9dde4" />
                </linearGradient>
              </defs>
              <path d="M21 43 C21 23, 29 11, 39 11 C47 11, 51 25, 51 43 Z" fill="url(#mxSantaRedNav)" />
              <path d="M40 11 C28 10, 18 15, 12 26 C18 22, 26 21, 34 23 Z" fill="url(#mxSantaRedNav)" />
              <rect x="17" y="39" width="38" height="11.5" rx="5.75" fill="url(#mxSantaFurNav)" />
              <circle cx="11" cy="27" r="5.5" fill="url(#mxSantaFurNav)" />
            </svg>
            <span className="mx-logo__metal">METAL</span>
            <span className="mx-logo__flix">FLIX</span>
          </a>

          <nav className="mx-links" aria-label="Navigation principale">
            {LINKS.map((link) => (
              <button
                key={link.key}
                type="button"
                className={active === link.key ? "is-active" : undefined}
                aria-current={active === link.key ? "page" : undefined}
                onClick={() => onNav(link.key)}
              >
                {link.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="mx-nav__right">
          <div className="mx-search">
            <span className="mx-search__icon" aria-hidden="true">
              <Search size={15} strokeWidth={2.2} />
            </span>
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => onQuery(event.target.value)}
              onFocus={onSearchFocus}
              placeholder="Rechercher..."
              aria-label="Rechercher dans le catalogue"
            />
            {query ? (
              <button
                type="button"
                className="mx-search__clear is-visible"
                aria-label="Effacer la recherche"
                onClick={() => {
                  onQuery("");
                  inputRef.current?.focus();
                }}
              >
                <X size={14} strokeWidth={2.2} />
              </button>
            ) : null}
          </div>

          <div className={`mx-profile${open ? " is-open" : ""}`} ref={boxRef}>
            <button
              type="button"
              className="mx-profile__btn"
              aria-label="Profil et watchlist"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              <span className="mx-profile__avatar" aria-hidden="true">
                {profileName ? profileName.slice(0, 1).toUpperCase() : <User size={16} strokeWidth={2.2} />}
                {watchlist.length ? <span className="mx-profile__dot">{watchlist.length}</span> : null}
              </span>
              <ChevronDown size={14} strokeWidth={2.4} className="mx-profile__chev" />
            </button>

            <div className="mx-dropdown" role="dialog" aria-label="Profil et watchlist">
              <div className="mx-dropdown__head">
                <span className="mx-profile__avatar mx-profile__avatar--lg" aria-hidden="true">
                  {profileName ? profileName.slice(0, 1).toUpperCase() : <User size={18} strokeWidth={2.2} />}
                </span>
                <div className="mx-dropdown__who">
                  <strong>{profileName ?? "Invité"}</strong>
                  <span className="mx-dropdown__status">
                    <i className="mx-live" aria-hidden="true" />
                    {profileName ? "Profil connecté" : "Historique local"}
                  </span>
                </div>
                <button
                  type="button"
                  className="mx-dropdown__account"
                  onClick={() => {
                    setOpen(false);
                    if (profileName) onAccount();
                    else onSignIn();
                  }}
                >
                  {profileName ? "Compte" : <LogIn size={14} />}
                </button>
              </div>

              <p className="mx-dropdown__title">
                <span>
                  <Bookmark size={13} strokeWidth={2.2} /> Ma watchlist
                </span>
                <span>{watchlist.length}</span>
              </p>

              {watchlist.length ? (
                <ul className="mx-wl">
                  {watchlist.slice(0, 8).map((item) => (
                    <li className="mx-wl__item" key={item.id}>
                      <button
                        type="button"
                        className="mx-wl__open"
                        onClick={() => {
                          setOpen(false);
                          onOpenItem(item);
                        }}
                      >
                        {item.poster ? (
                          <img className="mx-wl__thumb" src={item.poster} alt="" loading="lazy" />
                        ) : (
                          <span className="mx-wl__thumb mx-wl__thumb--empty" aria-hidden="true" />
                        )}
                        <span className="mx-wl__text">
                          <strong>{item.title}</strong>
                          <small>
                            {kindOf(item)}
                            {item.year ? ` · ${item.year}` : ""}
                          </small>
                        </span>
                      </button>
                      <span className="mx-wl__actions">
                        <button
                          type="button"
                          className="mx-wl__btn"
                          aria-label={`Lire ${item.title}`}
                          title="Lire"
                          onClick={() => {
                            setOpen(false);
                            onOpenItem(item);
                          }}
                        >
                          <Play size={13} strokeWidth={0} fill="currentColor" />
                        </button>
                        <button
                          type="button"
                          className="mx-wl__btn mx-wl__btn--remove"
                          aria-label={`Retirer ${item.title} de ma liste`}
                          title="Retirer"
                          onClick={() => onRemoveItem(item)}
                        >
                          <X size={13} strokeWidth={2.6} />
                        </button>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mx-wl__empty">
                  Votre liste est vide. Le signet d&apos;une affiche ajoute le titre ici.
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="mx-pills" aria-label="Navigation rapide">
        {LINKS.map((link) => (
          <button
            key={link.key}
            type="button"
            className={`mx-pill${active === link.key ? " is-active" : ""}`}
            onClick={() => onNav(link.key)}
          >
            {link.label}
          </button>
        ))}
      </div>
    </header>
  );
}
