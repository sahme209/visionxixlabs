"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { HeroAppDemo } from "./v19demo/HeroAppDemo";

interface StoryStep { title: string; copy: string; href: string; link: string; tag: string; visual: ReactNode; inline: ReactNode | null }

const shot = (src: string, alt: string) => <img src={src} alt={alt} loading="lazy" decoding="async" />;

const STEPS: readonly StoryStep[] = [
  {
    title: "Start where the work is.",
    copy: "Home shows what needs you, what shipped and a box to describe the next change. Pages sit in one row of tabs under a top bar, with the full menu behind ☰.",
    href: "/docs/desktop-install", link: "Install the desktop app", tag: "Desktop · Home",
    visual: shot("/images/app/desktop-home.webp", "V19 desktop Home with the top bar, page tabs and setup steps, sample workspace"),
    inline: shot("/images/app/desktop-home.webp", ""),
  },
  {
    title: "Ask. The Agent builds.",
    copy: "In Build mode the Agent answers anything, reads the code and works on its own v19/ branch: commits, tests and pull requests run without waiting. Merges, deploys, production and CI files always wait for a person.",
    href: "/docs/agent-gateway", link: "How Build mode is governed", tag: "Desktop · Agent · try it",
    visual: <div className="h-full overflow-hidden"><HeroAppDemo initialTab="agent" autoplay={false} /></div>,
    inline: shot("/docs/whats-new/2026-12-05/desktop-agent-one-column.webp", ""),
  },
  {
    title: "Everything that needs you, in one place.",
    copy: "Failed runs and approvals raise a count on the tab and the bell. Each item opens the exact run or approval, and clears once it is dealt with.",
    href: "/docs/approval-workflow", link: "Open the approval guide", tag: "Desktop · Needs you",
    visual: shot("/images/app/desktop-needs.webp", "Needs you panel listing a failed deploy and two approvals, with the bell menu open"),
    inline: shot("/images/app/desktop-needs.webp", ""),
  },
  {
    title: "Prove what happened.",
    copy: "Runs, approvals and outcomes are recorded separately, so delivery insights and audit history show what was approved and what actually shipped.",
    href: "/docs/audit-logs", link: "Understand audit history", tag: "Cockpit · Delivery insights",
    visual: shot("/docs/cockpit/insights.webp", "Delivery insights with run success rate and a daily run chart, sample workspace"),
    inline: shot("/docs/cockpit/insights.webp", ""),
  },
];

/** Framer-style sticky story: copy scrolls on the left, the product frame stays put and changes. */
export function ScrollStory() {
  const [active, setActive] = useState(0);
  const refs = useRef<(HTMLElement | null)[]>([]);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) setActive(Number((e.target as HTMLElement).dataset.index));
    }, { rootMargin: "-45% 0px -45% 0px" });
    refs.current.forEach((el) => el && observer.observe(el));
    return () => observer.disconnect();
  }, []);
  return (
    <section className="v19-story" aria-labelledby="v19-story-title">
      <div className="v19-story-head">
        <p className="v19-eyebrow">From question to production</p>
        <h2 id="v19-story-title" className="v19-h2">Free where it is safe.<br /><span>Governed where it counts.</span></h2>
        <p className="v19-lead">Real screens from the V19 desktop app and web cockpit, shown with a sample workspace.</p>
      </div>
      <div className="v19-story-grid">
        <div className="v19-story-steps">
          {STEPS.map((s, i) => (
            <article key={s.title} ref={(el) => { refs.current[i] = el; }} data-index={i} data-active={active === i} className="v19-story-step">
              <span className="num">0{i + 1}</span>
              <h3>{s.title}</h3>
              <p>{s.copy}</p>
              <Link href={s.href}>{s.link} <span aria-hidden="true">↗</span></Link>
              {s.inline && <div className="v19-story-inline" aria-hidden="true">{s.inline}</div>}
            </article>
          ))}
        </div>
        <div className="v19-story-sticky">
          <div className="v19-story-frame">
            {STEPS.map((s, i) => (
              <div key={s.title} className="v19-story-shot" data-active={active === i} aria-hidden={active !== i} inert={active !== i}>{s.visual}</div>
            ))}
            <span className="v19-story-tag">{STEPS[active].tag}</span>
          </div>
        </div>
      </div>
    </section>
  );
}
