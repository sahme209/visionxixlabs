"use client";

import { useEffect, useState } from "react";

type Item = { id: string; label: string };

function slug(text: string, taken: Set<string>): string {
  const base = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "section";
  let id = base;
  for (let n = 2; taken.has(id) || document.getElementById(id); n += 1) id = `${base}-${n}`;
  taken.add(id);
  return id;
}

/**
 * "On this page" rail for long reading pages (privacy, terms, accessibility).
 * It lists the page's own h2 headings, so the wording can never drift from the
 * document, and marks the part being read. Shown beside the text on wide
 * screens only; the document itself is unchanged.
 */
export function ReadingContents() {
  const [items, setItems] = useState<Item[]>([]);
  const [active, setActive] = useState<string | null>(null);

  useEffect(() => {
    const headings = Array.from(document.querySelectorAll<HTMLHeadingElement>(".public-reading-content h2"));
    const taken = new Set<string>();
    const found = headings.map((h) => {
      if (!h.id) h.id = slug(h.textContent ?? "", taken);
      return { id: h.id, label: (h.textContent ?? "").trim() };
    }).filter((item) => item.label);
    setItems(found);
    if (!headings.length) return;
    let frame = 0;
    const mark = () => {
      frame = 0;
      let current = headings[0];
      for (const h of headings) if (h.getBoundingClientRect().top <= 140) current = h;
      setActive(current.id);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(mark); };
    mark();
    window.addEventListener("scroll", onScroll, { passive: true });
    document.addEventListener("scroll", onScroll, { passive: true, capture: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("scroll", onScroll, { capture: true });
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <nav aria-label="On this page" className="craft-reading-toc">
      <p>On this page</p>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <a href={`#${item.id}`} aria-current={active === item.id ? "location" : undefined}>{item.label}</a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
