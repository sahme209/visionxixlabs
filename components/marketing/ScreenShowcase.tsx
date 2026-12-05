"use client";

import { useEffect, useRef } from "react";

const MARQUEE_A = [
  { src: "/images/app/desktop-home.webp", label: "Desktop · Home" },
  { src: "/docs/cockpit/insights.webp", label: "Cockpit · Delivery insights" },
  { src: "/images/app/desktop-account.webp", label: "Desktop · Account menu" },
  { src: "/docs/cockpit/checks.webp", label: "Cockpit · Checks" },
  { src: "/docs/cockpit/integrations.webp", label: "Cockpit · Integrations" },
  { src: "/docs/cockpit/mcp-servers.webp", label: "Cockpit · MCP servers" },
] as const;
const MARQUEE_B = [
  { src: "/images/app/desktop-needs.webp", label: "Desktop · Needs you" },
  { src: "/docs/cockpit/delivery-health.webp", label: "Cockpit · Delivery health" },
  { src: "/images/app/desktop-menu.webp", label: "Desktop · Full menu" },
  { src: "/docs/cockpit/custom-roles.webp", label: "Cockpit · Custom roles" },
  { src: "/docs/cockpit/lifecycles.webp", label: "Cockpit · Release lifecycles" },
  { src: "/docs/cockpit/audit-security.webp", label: "Cockpit · Audit and security" },
] as const;

/**
 * Three real desktop screens that fold flat as the section scrolls in, then two rows of real
 * screens drifting past. Scroll-linked via one CSS variable; reduced motion keeps them flat.
 */
export function ScreenShowcase({ eyebrow = "Inside V19", title = "Built to be read at a glance.", lead = "One top bar, one row of tabs, and a colour for every state. Real screens with a sample workspace.", marquee = true }: { eyebrow?: string; title?: string; lead?: string; marquee?: boolean } = {}) {
  const stage = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = stage.current;
    if (!el || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el?.style.setProperty("--p", "0");
      return;
    }
    let frame = 0;
    const update = () => {
      frame = 0;
      const r = el.getBoundingClientRect();
      const vh = window.innerHeight;
      // 1 when the stage top is at the bottom of the viewport, 0 once it reaches 25% from the top.
      const p = Math.min(1, Math.max(0, (r.top - vh * 0.25) / (vh * 0.75)));
      el.style.setProperty("--p", p.toFixed(3));
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("scroll", onScroll); window.removeEventListener("resize", onScroll); };
  }, []);
  return (
    <section className="v19-gallery" aria-labelledby="v19-gallery-title">
      <div className="v19-gallery-head">
        <p className="v19-eyebrow">{eyebrow}</p>
        <h2 id="v19-gallery-title" className="v19-h2">{title}</h2>
        <p className="v19-lead">{lead}</p>
      </div>
      <div ref={stage} className="v19-gallery-stage">
        <figure className="v19-gallery-card" data-pos="left"><img src="/images/app/desktop-menu.webp" alt="V19 desktop with the full menu open" loading="lazy" decoding="async" /></figure>
        <figure className="v19-gallery-card" data-pos="right"><img src="/images/app/desktop-account.webp" alt="V19 desktop account menu showing role, workspace and AI credits" loading="lazy" decoding="async" /></figure>
        <figure className="v19-gallery-card" data-pos="center"><img src="/images/app/desktop-needs.webp" alt="V19 Deployments with the Needs you panel and the bell menu" loading="lazy" decoding="async" /></figure>
      </div>
      <div className="v19-gallery-callouts">
        <p className="v19-callout"><b><i style={{ background: "var(--v19-red)" }} />Counts that lead somewhere</b><span>A number on a tab or the bell opens the exact failed run or approval.</span></p>
        <p className="v19-callout"><b><i style={{ background: "var(--v19-amber)" }} />Four colours, one meaning</b><span>Blue running, green passed, amber waiting on a person, red failed. Everywhere.</span></p>
        <p className="v19-callout"><b><i style={{ background: "var(--v19-green)" }} />Nothing more than a click away</b><span>Search or run any command with ⌘K. The full menu sits behind ☰.</span></p>
      </div>
      {marquee && <div className="v19-marquee" aria-label="More V19 screens">
        {[MARQUEE_A, MARQUEE_B].map((row, r) => (
          <div key={r} className="v19-marquee-row" data-reverse={r === 1}>
            {[...row, ...row].map((s, i) => (
              <figure key={`${s.src}-${i}`} aria-hidden={i >= row.length}>
                <img src={s.src} alt={i >= row.length ? "" : `${s.label}, sample workspace`} loading="lazy" decoding="async" />
                <figcaption>{s.label}</figcaption>
              </figure>
            ))}
          </div>
        ))}
      </div>}
    </section>
  );
}
