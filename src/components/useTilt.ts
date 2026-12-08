import { useEffect, useRef } from "react";

/**
 * Effet 3D subtil au survol (souris uniquement), comme la maquette : la carte
 * s'incline vers le curseur (4,2° par défaut), avance de 8 px et grossit
 * légèrement, pendant que le reflet suit le pointeur.
 *
 * L'inclinaison est posée directement dans le gestionnaire `mousemove`, comme
 * dans la maquette : elle reste juste même quand le navigateur ralentit les
 * images (onglet en arrière-plan, téléviseur).
 */
export function useTilt<T extends HTMLElement>(maxTilt = 4.2, zoomScale = 1.04, zPop = 8) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Tactile : aucun survol, donc aucune inclinaison (elle resterait figée).
    if (typeof window.matchMedia === "function" && !window.matchMedia("(hover: hover)").matches) return;

    const glare = el.querySelector<HTMLElement>(".mx-card__glare");

    const onMove = (event: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = event.clientX - rect.left;
      const y = event.clientY - rect.top;
      const rotateY = ((x - rect.width / 2) / (rect.width / 2)) * maxTilt;
      const rotateX = -((y - rect.height / 2) / (rect.height / 2)) * maxTilt;

      el.style.transform =
        `perspective(1000px) rotateX(${rotateX.toFixed(2)}deg) rotateY(${rotateY.toFixed(2)}deg) ` +
        `translateZ(${zPop}px) scale(${zoomScale})`;

      if (glare) {
        const pctX = ((x / rect.width) * 100).toFixed(1);
        const pctY = ((y / rect.height) * 100).toFixed(1);
        glare.style.background = `radial-gradient(circle at ${pctX}% ${pctY}%, rgba(255,255,255,0.16), transparent 62%)`;
      }
    };

    const onLeave = () => {
      el.style.transform = "perspective(1000px) rotateX(0deg) rotateY(0deg) translateZ(0px) scale(1)";
      if (glare) glare.style.background = "";
    };

    el.addEventListener("mousemove", onMove);
    el.addEventListener("mouseleave", onLeave);
    return () => {
      el.removeEventListener("mousemove", onMove);
      el.removeEventListener("mouseleave", onLeave);
    };
  }, [maxTilt, zPop, zoomScale]);

  return ref;
}
