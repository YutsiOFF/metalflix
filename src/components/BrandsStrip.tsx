import type { CSSProperties } from "react";
import BrandLogo from "./BrandLogos";

export interface BrandTile {
  key: string;
  label: string;
  /** Nombre de titres, pour l'infobulle seulement (la maquette n'affiche rien). */
  count: number;
  /** Halo de la tuile, ex. "rgba(229, 9, 20, 0.45)". */
  glow: string;
}

interface BrandsStripProps {
  tiles: BrandTile[];
  active: string | null;
  onPick: (key: string) => void;
}

/**
 * Bandeau de logotypes, comme la maquette : huit tuiles, le logo seul (pas de
 * compteur), et le halo de la couleur de la chaîne au survol. Chaque tuile
 * ouvre l'explorateur filtré.
 */
export default function BrandsStrip({ tiles, active, onPick }: BrandsStripProps) {
  if (!tiles.length) return null;

  return (
    <section className="mx-brands" aria-label="Chaînes et studios">
      {tiles.map((tile) => (
        <button
          key={tile.key}
          type="button"
          className={`mx-brand${active === tile.key ? " is-active" : ""}`}
          style={{ "--glow": tile.glow } as CSSProperties}
          onClick={() => onPick(tile.key)}
          title={tile.count ? `${tile.label} · ${tile.count.toLocaleString("fr-FR")} titres` : tile.label}
        >
          <BrandLogo brand={tile.key} label={tile.label} />
        </button>
      ))}
    </section>
  );
}
