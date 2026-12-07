"use client";

import { Children, useCallback, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

export type ProductChapter = { id: string; label: string };

/**
 * Shows one part of a long explanation at a time. Every part is rendered in
 * the page (so search engines and "find in page" on the open part still work);
 * the others are hidden until their tab is chosen. A link to a part's id, from
 * this page or another one, opens that part and scrolls to it.
 */
export function ProductChapters({ label, chapters, children }: { label: string; chapters: ReadonlyArray<ProductChapter>; children: ReactNode }) {
  const panels = Children.toArray(children);
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const tabs = useRef<Array<HTMLButtonElement | null>>([]);

  const openFromHash = useCallback(() => {
    const id = decodeURIComponent(window.location.hash.slice(1));
    if (!id) return;
    const at = chapters.findIndex((chapter) => chapter.id === id);
    if (at < 0) return;
    setActive(at);
    requestAnimationFrame(() => root.current?.scrollIntoView({ block: "start" }));
  }, [chapters]);

  useEffect(() => {
    const first = requestAnimationFrame(openFromHash);
    window.addEventListener("hashchange", openFromHash);
    return () => { cancelAnimationFrame(first); window.removeEventListener("hashchange", openFromHash); };
  }, [openFromHash]);

  // A click on a link to the part that is already in the address bar fires no
  // hashchange, so listen for those clicks too.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[href^='#']");
      if (!link) return;
      const id = link.getAttribute("href")!.slice(1);
      const at = chapters.findIndex((chapter) => chapter.id === id);
      if (at < 0) return;
      event.preventDefault();
      setActive(at);
      window.history.replaceState(null, "", `#${id}`);
      requestAnimationFrame(() => root.current?.scrollIntoView({ block: "start" }));
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [chapters]);

  // Keep the chosen tab in view when the row scrolls sideways on a phone.
  useEffect(() => {
    const tab = tabs.current[active];
    const row = tab?.parentElement;
    if (!tab || !row || row.scrollWidth <= row.clientWidth) return;
    row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }, [active]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const next = event.key === "Home" ? 0 : event.key === "End" ? chapters.length - 1 : step ? (active + step + chapters.length) % chapters.length : -1;
    if (next < 0) return;
    event.preventDefault();
    setActive(next);
    tabs.current[next]?.focus();
  };

  return (
    <div ref={root} className="craft-chapters">
      <div role="tablist" aria-label={label} className="craft-chapters-tabs" onKeyDown={onKeyDown}>
        {chapters.map((chapter, at) => (
          <button key={chapter.id} ref={(node) => { tabs.current[at] = node; }} type="button" role="tab" id={`chapter-tab-${chapter.id}`} aria-selected={at === active} aria-controls={`chapter-panel-${chapter.id}`} tabIndex={at === active ? 0 : -1} onClick={() => setActive(at)}>
            {chapter.label}
          </button>
        ))}
      </div>
      {chapters.map((chapter, at) => (
        <div key={chapter.id} role="tabpanel" id={`chapter-panel-${chapter.id}`} aria-labelledby={`chapter-tab-${chapter.id}`} hidden={at !== active} className="craft-chapters-panel">
          {panels[at]}
        </div>
      ))}
    </div>
  );
}
