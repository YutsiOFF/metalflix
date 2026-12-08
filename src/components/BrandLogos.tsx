interface BrandLogoProps {
  brand: string;
  label: string;
}

/**
 * Logos du bandeau de chaînes, repris trait pour trait de la maquette :
 * mêmes tracés, mêmes viewBox, mêmes tailles de texte et d'interlettrage.
 * Ils héritent de la couleur de la tuile (`fill: currentColor`), donc le halo
 * et l'éclaircissement au survol restent ceux du CSS.
 */
export default function BrandLogo({ brand, label }: BrandLogoProps) {
  switch (brand) {
    case "disney":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 60" role="img" aria-label={label}>
          <path
            d="M22 44 C15 32, 30 12, 75 12 C110 12, 130 22, 130 30"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            opacity="0.5"
          />
          <text
            x="90"
            y="42"
            textAnchor="middle"
            fontFamily="Georgia, serif"
            fontStyle="italic"
            fontWeight="700"
            fontSize="30"
            letterSpacing="1.5"
          >
            Disney
          </text>
        </svg>
      );

    case "pixar":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 50" role="img" aria-label={label}>
          <text
            x="90"
            y="34"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="600"
            fontSize="22"
            letterSpacing="10"
          >
            PIXAR
          </text>
        </svg>
      );

    case "marvel":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 54" role="img" aria-label={label}>
          <rect x="22" y="9" width="136" height="36" rx="2" fill="none" stroke="currentColor" strokeWidth="2.5" />
          <text
            x="90"
            y="37"
            textAnchor="middle"
            fontFamily="'Bebas Neue', Impact, sans-serif"
            fontWeight="700"
            fontSize="31"
            letterSpacing="3"
          >
            MARVEL
          </text>
        </svg>
      );

    case "dc":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 120 60" role="img" aria-label={label}>
          <circle cx="60" cy="30" r="23" fill="none" stroke="currentColor" strokeWidth="3.5" />
          <text
            x="60"
            y="39"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="800"
            fontSize="25"
            letterSpacing="-1"
          >
            DC
          </text>
        </svg>
      );

    case "canal":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 54" role="img" aria-label={label}>
          <rect x="16" y="10" width="148" height="34" rx="3" fill="none" stroke="currentColor" strokeWidth="2.2" />
          <text
            x="80"
            y="35"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="800"
            fontSize="21"
            letterSpacing="1.5"
          >
            CANAL
          </text>
          <path d="M134 20 v14 M127 27 h14" stroke="currentColor" strokeWidth="4" strokeLinecap="square" />
        </svg>
      );

    case "netflix":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 54" role="img" aria-label={label}>
          <text
            x="90"
            y="38"
            textAnchor="middle"
            fontFamily="'Bebas Neue', sans-serif"
            fontWeight="800"
            fontSize="33"
            letterSpacing="2.5"
          >
            NETFLIX
          </text>
        </svg>
      );

    case "starwars":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 56" role="img" aria-label={label}>
          <text
            x="90"
            y="25"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="800"
            fontSize="16"
            letterSpacing="4"
          >
            STAR
          </text>
          <text
            x="90"
            y="45"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="800"
            fontSize="16"
            letterSpacing="4"
          >
            WARS
          </text>
        </svg>
      );

    case "appletv":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 54" role="img" aria-label={label}>
          <text
            x="86"
            y="36"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="700"
            fontSize="24"
            letterSpacing="-0.5"
          >
            tv
          </text>
          <path d="M110 21 v12 M104 27 h12" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      );

    // Prime Video et Paramount+ ne sont pas dans la maquette : même cadre, même
    // graisse, pour qu'ils ne détonnent pas à côté des logos repris tels quels.
    case "prime":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 54" role="img" aria-label={label}>
          <text
            x="90"
            y="31"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="700"
            fontSize="24"
            letterSpacing="-0.5"
          >
            prime
          </text>
          <text
            x="90"
            y="45"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="700"
            fontSize="11"
            letterSpacing="4"
          >
            VIDEO
          </text>
        </svg>
      );

    case "paramount":
      return (
        <svg className="mx-brand__logo" viewBox="0 0 180 54" role="img" aria-label={label}>
          <text
            x="84"
            y="35"
            textAnchor="middle"
            fontFamily="Inter, sans-serif"
            fontWeight="800"
            fontSize="19"
            letterSpacing="0.5"
          >
            PARAMOUNT
          </text>
          <path d="M150 21 v14 M143 28 h14" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        </svg>
      );

    default:
      return <span className="mx-brand__word">{label}</span>;
  }
}
