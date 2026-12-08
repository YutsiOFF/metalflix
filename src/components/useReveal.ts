import { useEffect, useRef, useState } from "react";

/**
 * Apparition au scroll : la rangée reste transparente jusqu'à ce qu'elle entre
 * dans la fenêtre, puis se pose. Les navigateurs sans IntersectionObserver
 * l'affichent tout de suite.
 */
export function useReveal<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    if (seen) return;
    const el = ref.current;
    if (!el) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setSeen(true);
            observer.disconnect();
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.04 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [seen]);

  return { ref, seen };
}
