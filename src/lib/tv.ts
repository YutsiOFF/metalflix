/**
 * Mode télécommande : l'appli TV (tv-app/, user-agent « MetalFlixTV ») ou un
 * navigateur de télé. Rien de tout ça ne s'active sur PC ni sur téléphone.
 *
 *  - flèches : on passe d'un élément à l'autre dans la direction pressée
 *    (navigation spatiale), avec un contour bien visible ;
 *  - OK : clique (les boutons et les cartes le gèrent déjà) ;
 *  - Retour : l'appli appelle window.mfBack(), qui ferme ce qui est ouvert,
 *    remonte en haut puis revient à l'accueil ; false = on peut quitter.
 *
 * Pour tester sur PC : ajouter ?tv=1 à l'adresse (?tv=0 pour arrêter).
 */

const TV_UA = /MetalFlixTV|Android TV|GoogleTV|AFT[A-Z0-9]|BRAVIA|SMART-TV|SmartTV|SMARTTV|Tizen|Web0S|webOS|NetCast|HbbTV|CrKey/i;
const FORCE_KEY = "metalflix:tv";

let tv: boolean | null = null;

export function isTv(): boolean {
  if (tv !== null) return tv;
  let forced: string | null = null;
  try {
    const param = new URLSearchParams(window.location.search).get("tv");
    if (param === "1" || param === "0") localStorage.setItem(FORCE_KEY, param);
    forced = localStorage.getItem(FORCE_KEY);
  } catch {
    // Stockage bloqué : on s'en tient à l'user-agent.
  }
  tv = forced === "1" ? true : forced === "0" ? false : TV_UA.test(navigator.userAgent);
  return tv;
}

/** L'appli et les pages qui veulent savoir si l'on est dans l'appli TV elle-même. */
// Posée tout de suite : le site (chargé juste après) s'en sert pour alléger l'affichage.
if (typeof document !== "undefined" && isTv()) document.documentElement.classList.add("is-tv");

export function isTvApp(): boolean {
  return /MetalFlixTV/.test(navigator.userAgent);
}

/** Les affiches : OK les ouvre, leurs petits boutons (lecture, ma liste) sont aussi dans la fiche. */
const CARDS = ".mx-card, .mx-saga-card, .media-card, .top10-card, .saga-card";

const SKIP = ".row-see-all, .hero-dot";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function visible(el: HTMLElement): boolean {
  const rect = el.getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) return false;
  return styleOk(el);
}

/** La partie coûteuse (style calculé) : faite seulement sur les quelques éléments retenus. */
function styleOk(el: HTMLElement): boolean {
  if (el.closest("[inert], [aria-hidden='true']")) return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) return false;
  return true;
}

/** La fenêtre ouverte la plus haute (fiche, lecteur, compte…) borne la navigation. */
function scope(): ParentNode {
  const modals = document.querySelectorAll<HTMLElement>('[aria-modal="true"], .mf-castmenu, .mf-trailer');
  for (let index = modals.length - 1; index >= 0; index -= 1) {
    if (visible(modals[index])) return modals[index];
  }
  return document;
}

/**
 * Ce qu'on peut sélectionner. Pour rester rapide sur un décodeur, on ne lit ici
 * que la taille (une seule mise en page) ; le style n'est vérifié qu'au moment
 * de choisir, sur les meilleurs candidats seulement.
 */
function candidates(): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const el of scope().querySelectorAll<HTMLElement>(FOCUSABLE)) {
    if (el.classList.contains("mf-modal__backdrop")) continue;
    // Petits liens « Voir tout » et points de la vedette : ils feraient une étape
    // de plus entre deux rangées (la vedette défile toute seule).
    if (el.matches(SKIP)) continue;
    // Les petits boutons dans une affiche (watchlist…) : la fiche les a aussi.
    if (!el.matches(CARDS) && el.closest(CARDS)) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;
    out.push(el);
  }
  return out;
}

type Dir = "left" | "right" | "up" | "down";

/**
 * Le plus proche dans la direction voulue.
 * Haut / bas : d'abord la rangée la plus proche (comme Netflix), puis dans
 * cette rangée l'élément le mieux aligné. Gauche / droite : le plus proche en
 * pénalisant le décalage vertical.
 */
function nextIn(dir: Dir, from: HTMLElement, list: HTMLElement[]): HTMLElement | null {
  const a = from.getBoundingClientRect();
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  const scored: { el: HTMLElement; score: number; main: number; b: DOMRect }[] = [];
  for (const el of list) {
    if (el === from || from.contains(el) || el.contains(from)) continue;
    const b = el.getBoundingClientRect();
    const bx = b.left + b.width / 2;
    const by = b.top + b.height / 2;
    let main: number;
    let side: number;
    // Gauche / droite restent dans la même rangée (sinon la croix d'une fiche
    // « attrape » la flèche depuis un épisode).
    if ((dir === "left" || dir === "right") && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) < 4) continue;
    if (dir === "right") {
      if (bx <= ax + 2 || b.right <= a.right) continue;
      main = Math.max(0, b.left - a.right);
      side = Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom)) + Math.abs(by - ay) * 0.3;
    } else if (dir === "left") {
      if (bx >= ax - 2 || b.left >= a.left) continue;
      main = Math.max(0, a.left - b.right);
      side = Math.max(0, Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom)) + Math.abs(by - ay) * 0.3;
    } else if (dir === "down") {
      if (by <= ay + 2 || b.bottom <= a.bottom) continue;
      main = Math.max(0, b.top - a.bottom);
      side = Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right)) + Math.abs(bx - ax) * 0.3;
    } else {
      if (by >= ay - 2 || b.top >= a.top) continue;
      main = Math.max(0, a.top - b.bottom);
      side = Math.max(0, Math.max(a.left, b.left) - Math.min(a.right, b.right)) + Math.abs(bx - ax) * 0.3;
    }
    scored.push({ el, score: main + side * 2, main, b });
  }
  if (dir === "up" || dir === "down") {
    // Pages en colonnes (genres de la recherche, menu du compte) : haut / bas
    // restent dans la colonne où l'on est, tant qu'il y a quelque chose.
    const column = from.closest("aside");
    const inColumn = scored.filter(({ el }) => {
      const other = el.closest("aside");
      if (column) return other === column;
      return !(other && other.parentElement?.contains(from));
    });
    const pool = inColumn.length ? inColumn : scored;
    // Un élément très large (barre de recherche) : on vise son début, pas son milieu.
    const refX = a.width > 420 ? a.left + 60 : ax;
    // La rangée la plus proche : tout ce qui commence à peu près au même niveau.
    const byMain = pool.slice().sort((x, y) => x.main - y.main);
    for (const first of byMain) {
      if (!styleOk(first.el)) continue;
      const edge = dir === "down" ? first.b.top : first.b.bottom;
      const band = pool.filter(
        (item) => Math.abs((dir === "down" ? item.b.top : item.b.bottom) - edge) <= 28 || item.main <= first.main + 12,
      );
      band.sort((x, y) => {
        const dx = (r: DOMRect) => Math.max(0, Math.max(a.left, r.left) - Math.min(a.right, r.right)) * 4 + Math.abs(r.left + r.width / 2 - refX);
        return dx(x.b) - dx(y.b);
      });
      for (const { el } of band) if (styleOk(el)) return el;
    }
    return null;
  }
  scored.sort((x, y) => x.score - y.score);
  for (const { el } of scored) if (styleOk(el)) return el;
  return null;
}

/** Point de départ : « Lecture » de l'accueil ou de la fiche, sinon le premier visible en haut à gauche. */
function firstOnScreen(list: HTMLElement[]): HTMLElement | null {
  const start = list.find(
    (el) => el.matches(".mx-btn-play, .mf-detail__play, [data-tv-start], .detail-modal .btn-primary") && styleOk(el),
  );
  if (start) return start;
  const onScreen = list.filter((el) => {
    const r = el.getBoundingClientRect();
    return r.bottom > 0 && r.top < window.innerHeight && r.right > 0 && r.left < window.innerWidth;
  });
  const pool = onScreen.length ? onScreen : list;
  pool.sort((x, y) => {
    const a = x.getBoundingClientRect();
    const b = y.getBoundingClientRect();
    return a.top - b.top || a.left - b.left;
  });
  return pool.find(styleOk) ?? null;
}

function focusEl(el: HTMLElement, dir: Dir | null, fast = false) {
  el.focus({ preventScroll: true });
  const vertical = dir === "up" || dir === "down" || dir === null;
  try {
    // Flèche maintenue : on suit sans animation, sinon la page traîne derrière.
    el.scrollIntoView({ behavior: fast ? "auto" : "smooth", block: vertical ? "center" : "nearest", inline: "nearest" });
  } catch {
    el.scrollIntoView(false);
  }
}

const DIRS: Record<string, Dir> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  Left: "left",
  Right: "right",
  Up: "up",
  Down: "down",
};

function onKey(event: KeyboardEvent) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
  const dir = DIRS[event.key];
  if (!dir) return;

  const active = document.activeElement as HTMLElement | null;
  // Dans un champ texte, gauche/droite déplacent le curseur.
  if (active && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) {
    const type = (active as HTMLInputElement).type;
    if ((dir === "left" || dir === "right") && type !== "range") return;
  }
  // Curseur de volume / de progression : gauche/droite le règlent.
  if (active && active.tagName === "INPUT" && (active as HTMLInputElement).type === "range") {
    if (dir === "left" || dir === "right") return;
  }

  const list = candidates();
  if (!list.length) return;
  const from = active && active !== document.body && list.includes(active) ? active : null;
  const target = from ? nextIn(dir, from, list) : firstOnScreen(list);
  event.preventDefault();
  if (target) {
    focusEl(target, dir, event.repeat);
  } else if (dir === "up" || dir === "down") {
    // Plus rien à sélectionner : on fait défiler (texte d'une fiche, bas de page…).
    const step = (dir === "down" ? 1 : -1) * Math.round(window.innerHeight * 0.4);
    let box: HTMLElement | null = from;
    while (box && box !== document.body) {
      const style = getComputedStyle(box);
      if (/(auto|scroll)/.test(style.overflowY) && box.scrollHeight > box.clientHeight + 4) break;
      box = box.parentElement;
    }
    const behavior: ScrollBehavior = event.repeat ? "auto" : "smooth";
    const area = scope();
    if (area !== document) {
      // Une fenêtre est ouverte : on fait défiler son contenu, jamais la page derrière.
      if (!box || box === document.body || !(area as HTMLElement).contains(box)) {
        box = (area as HTMLElement).scrollHeight > (area as HTMLElement).clientHeight + 4 ? (area as HTMLElement) : null;
      }
      box?.scrollBy({ top: step, behavior });
    } else if (box && box !== document.body) box.scrollBy({ top: step, behavior });
    else window.scrollBy({ top: step, behavior });
  }
}

/** Ferme ce qui est ouvert. Renvoie true si quelque chose a été fait. */
type AppBack = () => boolean;
let appBack: AppBack | null = null;
export function setAppBack(handler: AppBack | null) {
  appBack = handler;
}
// Le site (src/site/site.js, sans import) s'enregistre par cette porte.
(window as Window & { __mfSetAppBack?: typeof setAppBack }).__mfSetAppBack = setAppBack;

function escape(): void {
  const init = { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true } as KeyboardEventInit;
  (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", init));
}

export function mfBack(): boolean {
  if (document.fullscreenElement) {
    document.exitFullscreen().catch(() => undefined);
    return true;
  }
  const opened = Array.from(
    document.querySelectorAll<HTMLElement>('[role="dialog"], [aria-modal="true"], .mf-castmenu, .mf-trailer'),
  ).some(visible);
  if (opened) {
    escape();
    return true;
  }
  if (appBack?.()) {
    // Retour à l'accueil : la sélection repart de « Lecture », jamais dans le vide.
    window.setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      if (!active || active === document.body || !visible(active)) firstOnScreen(candidates())?.focus({ preventScroll: true });
    }, 180);
    return true;
  }
  if (window.scrollY > 200) {
    window.scrollTo({ top: 0, behavior: "smooth" });
    const first = firstOnScreen(candidates());
    first?.focus({ preventScroll: true });
    return true;
  }
  return false;
}

/** À appeler une fois, avant le premier rendu. */
export function initTv(): void {
  if (!isTv()) return;
  document.documentElement.classList.add("is-tv");

  // Une télé 1080p annonce souvent 960 px de large : la mise en page « téléphone ».
  // On fixe une largeur de bureau, que l'appli met à l'échelle de l'écran.
  if (window.innerWidth < 1200 || isTvApp()) {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) meta.content = "width=1280, user-scalable=no";
  }

  window.addEventListener("keydown", onKey);
  (window as Window & { mfBack?: () => boolean }).mfBack = mfBack;

  // Une fiche, le lecteur ou une fenêtre s'ouvre : la sélection saute dedans
  // (sur « Lecture » quand il y en a un), sinon OK agirait sur ce qu'il y a derrière.
  let lastScope: ParentNode = document;
  let pending = 0;
  const RELEVANT = '[role="dialog"], [aria-modal="true"], .modal-backdrop, .subview-panel';
  new MutationObserver((mutations) => {
    const matters = mutations.some(
      (mutation) =>
        mutation.type === "childList"
          ? Array.from(mutation.addedNodes).some((node) => node instanceof HTMLElement && (node.matches?.(RELEVANT) || node.querySelector?.(RELEVANT))) ||
            Array.from(mutation.removedNodes).some((node) => node instanceof HTMLElement && (node.matches?.(RELEVANT) || node.querySelector?.(RELEVANT))) ||
            (mutation.target instanceof HTMLElement && Boolean(mutation.target.closest(RELEVANT)))
          : mutation.target instanceof HTMLElement && mutation.target.matches(RELEVANT),
    );
    if (!matters) return;
    window.clearTimeout(pending);
    pending = window.setTimeout(() => {
      const now = scope();
      if (now === lastScope) {
        // Même fenêtre, mais son contenu vient d'arriver (fiche chargée depuis
        // TMDB) : si on attendait sur la croix ou dans le vide, on passe sur « Regarder ».
        const active = document.activeElement as HTMLElement | null;
        if (now !== document && (!active || active === document.body || active.matches(".modal-close-btn"))) {
          const start = (now as HTMLElement).querySelector<HTMLElement>("[data-tv-start], .detail-modal .btn-primary");
          if (start && visible(start)) start.focus({ preventScroll: true });
        }
        return;
      }
      lastScope = now;
      const active = document.activeElement;
      if (now !== document && (now as HTMLElement).querySelector?.(".mfp")) {
        if (active instanceof HTMLElement) active.blur();
        return;
      }
      if (now !== document && active && (now as HTMLElement).contains(active)) return;
      // Retour à la page : on retrouve l'affiche d'où l'on venait.
      if (now === document && lastPageFocus?.isConnected && visible(lastPageFocus)) {
        lastPageFocus.focus({ preventScroll: true });
        const r = lastPageFocus.getBoundingClientRect();
        if (r.bottom < 60 || r.top > window.innerHeight - 40) lastPageFocus.scrollIntoView({ block: "center", inline: "nearest" });
        return;
      }
      const first = firstOnScreen(candidates());
      if (first) first.focus({ preventScroll: true });
    }, 120);
  }).observe(document.body, {
    childList: true,
    subtree: true,
    // Le site ouvre et ferme ses fenêtres en changeant une classe (.open).
    attributes: true,
    attributeFilter: ["class", "hidden"],
  });

  let lastPageFocus: HTMLElement | null = null;
  document.addEventListener("focusin", (event) => {
    if (scope() === document) lastPageFocus = event.target as HTMLElement;
  });

  // Au démarrage : « Lecture » de la vedette est sélectionné d'office, la
  // première flèche navigue déjà (pas d'appui « dans le vide »).
  const started = Date.now();
  const autoFocus = () => {
    const active = document.activeElement;
    if (active && active !== document.body) return;
    const start = document.querySelector<HTMLElement>("[data-tv-start]");
    if (start && scope() === document && visible(start)) start.focus({ preventScroll: true });
    else if (Date.now() - started < 15000) window.setTimeout(autoFocus, 300);
  };
  window.setTimeout(autoFocus, 300);

  // Un clic à la souris (Fire TV avec souris, PC en ?tv=1) garde le contour discret.
  document.addEventListener("mousedown", () => document.documentElement.classList.add("is-tv-mouse"));
  window.addEventListener("keydown", () => document.documentElement.classList.remove("is-tv-mouse"), true);
}
