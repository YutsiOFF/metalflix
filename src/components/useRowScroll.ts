import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Défilement d'une rangée horizontale : les flèches n'apparaissent que du côté
 * où il reste des cartes, et le glissement se fait image par image (le smooth
 * natif se fait avaler par le décodage des affiches, puis saute).
 */
export function useRowScroll<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const glide = useRef<{ frame: number; target: number } | null>(null);
  const frame = useRef(0);
  const [edges, setEdges] = useState({ prev: false, next: false });

  const updateEdges = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const next = {
      prev: el.scrollLeft > 8,
      next: el.scrollLeft + el.clientWidth < el.scrollWidth - 8,
    };
    setEdges((previous) => (previous.prev === next.prev && previous.next === next.next ? previous : next));
  }, []);

  function onScroll() {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      updateEdges();
    });
  }

  useEffect(() => {
    updateEdges();
    const el = ref.current;
    if (!el) return;
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", updateEdges);
      return () => {
        window.removeEventListener("resize", updateEdges);
        if (frame.current) cancelAnimationFrame(frame.current);
        frame.current = 0;
      };
    }
    const observer = new ResizeObserver(updateEdges);
    observer.observe(el);
    return () => {
      observer.disconnect();
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [updateEdges]);

  /** Une page vers la gauche ou la droite, en glissement. */
  function page(direction: -1 | 1, ratio = 0.85) {
    const el = ref.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    const base = glide.current ? glide.current.target : el.scrollLeft;
    const target = Math.max(0, Math.min(max, base + direction * el.clientWidth * ratio));
    if (glide.current) cancelAnimationFrame(glide.current.frame);

    const from = el.scrollLeft;
    const distance = target - from;
    const duration = 520;
    const started = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - started) / duration);
      el.scrollLeft = from + distance * (1 - Math.pow(1 - t, 3));
      if (t < 1) {
        glide.current = { frame: requestAnimationFrame(step), target };
      } else {
        glide.current = null;
        updateEdges();
      }
    };
    glide.current = { frame: requestAnimationFrame(step), target };
  }

  return { ref, edges, page, onScroll, updateEdges };
}
