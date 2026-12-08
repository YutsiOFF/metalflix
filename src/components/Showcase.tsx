import { useEffect, useRef, useState } from "react";
import { ChevronRight, Sparkles } from "lucide-react";
import type { Title } from "../lib/catalog";
import { loadBackdrops } from "../lib/artwork";
import Rail from "./Rail";

interface ShowcaseProps {
  id?: string;
  head: string;
  kicker: string;
  badge: string;
  featured: Title;
  items: Title[];
  series?: boolean;
  onOpen: (item: Title) => void;
  wantedIds: Set<number>;
  onToggleWatch: (item: Title) => void;
  onSeeAll?: () => void;
}

/** L'image large de la maquette, pas la vignette. */
function wide(url: string): string {
  return url.replace(/\/t\/p\/\w+\//, "/t/p/w1280/");
}

/**
 * Bandeau « vitrine » : un fond large, un vignettage, le libellé « Série en
 * vedette » / « Film en vedette » et la rangée d'affiches posée dessus, sans
 * trait de séparation avec la page. Le fond prend l'image large de l'affiche
 * survolée, puis revient à celle du titre en vedette.
 */
export default function Showcase({
  id,
  head,
  kicker,
  badge,
  featured,
  items,
  series = false,
  onOpen,
  wantedIds,
  onToggleWatch,
  onSeeAll,
}: ShowcaseProps) {
  const [backdrop, setBackdrop] = useState("");
  const [hover, setHover] = useState<{ id: number; url: string; title: string } | null>(null);
  const lastHover = useRef<number | null>(null);

  useEffect(() => {
    if (!featured) return;
    let alive = true;
    loadBackdrops([featured.id], series).then((map) => {
      if (!alive) return;
      setBackdrop(map[String(featured.id)] ?? "");
    });
    return () => {
      alive = false;
    };
  }, [featured, series]);

  /** L'image de l'affiche survolée se charge à la volée (elle est mise en cache). */
  function onHoverItem(item: Title | null) {
    const targetId = item ? item.id : null;
    lastHover.current = targetId;
    if (!item || targetId == null) {
      setHover(null);
      return;
    }
    loadBackdrops([targetId], series).then((map) => {
      // Le survol a pu changer avant la réponse : on ne garde que la dernière
      // affiche visée.
      if (lastHover.current !== targetId) return;
      const url = map[String(targetId)];
      if (url) setHover({ id: targetId, url, title: item.title });
    });
  }

  if (!featured || !items.length) return null;

  const shown = hover?.url ? wide(hover.url) : "";
  const pillTitle = hover?.title;

  return (
    <section
      id={id}
      className="mx-showcase"
      aria-label={head}
      onMouseLeave={() => {
        lastHover.current = null;
        setHover(null);
      }}
    >
      <div
        className={`mx-showcase__bg${shown ? " is-behind" : ""}`}
        style={backdrop ? { backgroundImage: `url("${wide(backdrop)}")` } : undefined}
        aria-hidden="true"
      />
      <div
        className={`mx-showcase__bg mx-showcase__bg--hover${shown ? " is-on" : ""}`}
        style={shown ? { backgroundImage: `url("${shown}")` } : undefined}
        aria-hidden="true"
      />
      <div className="mx-showcase__veil" aria-hidden="true" />

      <div className="mx-showcase__bar">
        <div className="mx-showcase__left">
          <span className="mx-showcase__kicker">
            <i className="mx-showcase__dot" aria-hidden="true" />
            {kicker}
          </span>
          <div className="mx-showcase__titlegroup">
            <h2 className="mx-row__title">{head}</h2>
            {onSeeAll ? (
              <button type="button" className="mx-row__more" onClick={onSeeAll}>
                Tout voir
                <ChevronRight size={14} strokeWidth={2.6} />
              </button>
            ) : null}
          </div>
        </div>
        <span className="mx-showcase__pill">
          <Sparkles size={12} />
          {badge} · {pillTitle ?? featured.title}
        </span>
      </div>

      <Rail
        head={head}
        bare
        reveal={false}
        items={items}
        onOpen={onOpen}
        wantedIds={wantedIds}
        onToggleWatch={onToggleWatch}
        onHoverItem={onHoverItem}
      />
    </section>
  );
}
