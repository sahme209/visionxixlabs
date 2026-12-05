"use client";

import Image from "next/image";
import { useEffect, useRef } from "react";

/**
 * A large product screenshot that starts tilted back and settles flat as it
 * scrolls into view. Static (flat) for reduced motion.
 */
export function TiltShot({ src, alt, caption, width = 1600, height = 1000, priority = true }: { src: string; alt: string; caption?: string; width?: number; height?: number; priority?: boolean }) {
  const ref = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight || 1;
      const p = Math.min(1, Math.max(0, (vh - r.top) / (vh * 0.85)));
      el.style.setProperty("--p", p.toFixed(3));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); if (frame) cancelAnimationFrame(frame); };
  }, []);

  return (
    <figure ref={ref} className="v19-tilt">
      <div className="v19-tilt-frame">
        <Image src={src} alt={alt} width={width} height={height} sizes="(min-width: 1280px) 1180px, 94vw" priority={priority} />
      </div>
      {caption && <figcaption className="v19-tilt-caption">{caption}</figcaption>}
    </figure>
  );
}
