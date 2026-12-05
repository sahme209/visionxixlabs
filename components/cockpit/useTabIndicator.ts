"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export type TabIndicator = { left: number; width: number; animate: boolean };

/**
 * Measures the current tab (aria-current="page") inside a tab row so one underline can slide
 * between tabs instead of jumping. The first measurement places it without animating.
 */
export function useTabIndicator(nav: RefObject<HTMLElement | null>, currentKey: unknown): TabIndicator | undefined {
  const [indicator, setIndicator] = useState<TabIndicator>();
  const placed = useRef(false);
  useIsomorphicLayoutEffect(() => {
    const row = nav.current;
    if (!row) return;
    const measure = () => {
      const current = row.querySelector<HTMLElement>('[aria-current="page"]');
      if (!current || !current.offsetWidth) { placed.current = false; setIndicator(undefined); return; }
      const next = { left: current.offsetLeft, width: current.offsetWidth, animate: placed.current };
      placed.current = true;
      setIndicator(previous => previous && previous.left === next.left && previous.width === next.width ? previous : next);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [nav, currentKey]);
  return indicator;
}
