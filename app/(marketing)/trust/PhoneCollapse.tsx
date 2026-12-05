"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import "./phone-collapse.css";

/**
 * On phones, shows only the first few items of a long list or table, with a "Show all" button.
 * Everything stays in the page (search, print, deep links and assistive tech still see it); the
 * rest is hidden with CSS below 768px only. A link to an item inside (e.g. #control-ACC-01)
 * opens the list so the target is visible. Desktop is unchanged.
 */
export function PhoneCollapse({ total, noun, limit = 4, children }: { total: number; noun: string; limit?: 3 | 4 | 5 | 6; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    let frame = 0;
    const reveal = () => {
      const hash = decodeURIComponent(window.location.hash.slice(1));
      if (!hash || !ref.current) return;
      const target = document.getElementById(hash);
      if (target && ref.current.contains(target)) {
        setOpen(true);
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(() => target.scrollIntoView?.({ block: "start" }));
      }
    };
    reveal();
    window.addEventListener("hashchange", reveal);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("hashchange", reveal);
    };
  }, []);

  const hidden = Math.max(0, total - limit);
  return (
    <div ref={ref} id={id} className="phone-collapse" data-open={open ? "true" : "false"} data-limit={limit}>
      {children}
      {hidden > 0 && (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((o) => !o)}
          className="phone-collapse-toggle mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-full border border-white/12 bg-white/[0.03] px-4 text-[13px] font-medium text-zinc-200 hover:bg-white/[0.06] md:hidden"
        >
          {open ? `Show fewer ${noun}` : `Show all ${total} ${noun}`}
        </button>
      )}
    </div>
  );
}
