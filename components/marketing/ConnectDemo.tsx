"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { IntegrationCatalogLogo } from "./IntegrationCatalogLogo";
import type { PublicCatalogEntry } from "@/lib/integrations/publicIntegrationCatalog";

const FEATURED = ["github", "aws", "okta", "datadog", "pagerduty", "argo_cd", "sentry", "webhooks"] as const;
const OPS: Record<string, string> = { read: "Reads", change: "Changes, each with its own approval", events: "Receives events" };
const tone = (label: string) => (label === "available" ? "green" : label === "planned" ? "idle" : "amber");

/**
 * Interactive connection explorer for the Integrations hero. Pick a tool, see exactly what V19
 * can and cannot do with it. Wording comes straight from the public catalog, so it never
 * claims more than the catalog does. One finite pass of auto-advance while visible; any click
 * stops it. Nothing connects from this page.
 */
export function ConnectDemo({ entries }: { entries: PublicCatalogEntry[] }) {
  const items = FEATURED.map((id) => entries.find((e) => e.id === id)).filter((e): e is PublicCatalogEntry => !!e);
  const [index, setIndex] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const touched = useRef(false);
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer: number | undefined;
    let step = 0;
    const stop = () => { if (timer !== undefined) window.clearInterval(timer); timer = undefined; };
    const observer = new IntersectionObserver(([e]) => {
      if (e?.isIntersecting && !touched.current && step < items.length - 1 && timer === undefined) {
        timer = window.setInterval(() => {
          if (touched.current || document.hidden) return;
          step += 1;
          setIndex(step);
          if (step >= items.length - 1) stop();
        }, 2600);
      } else if (!e?.isIntersecting) stop();
    }, { threshold: 0.4 });
    if (root.current) observer.observe(root.current);
    return () => { stop(); observer.disconnect(); };
  }, [items.length]);
  const item = items[index];
  if (!item) return null;
  return (
    <div ref={root} className="v19-connect">
      <div className="v19-connect-picker" role="tablist" aria-label="Pick a tool">
        {items.map((e, i) => (
          <button key={e.id} type="button" role="tab" aria-selected={i === index} aria-controls="v19-connect-panel" onClick={() => { touched.current = true; setIndex(i); }}>
            <IntegrationCatalogLogo id={e.id} />
            <span>{e.name}</span>
          </button>
        ))}
      </div>
      <div id="v19-connect-panel" role="tabpanel" className="v19-connect-panel" key={item.id}>
        <div className="v19-connect-head">
          <IntegrationCatalogLogo id={item.id} />
          <div>
            <p className="v19-connect-name">{item.name} <span aria-hidden="true">→</span> V19</p>
            <p className="v19-connect-badge" data-tone={tone(item.availability.label)}><i />{item.availability.label}</p>
          </div>
        </div>
        <p className="v19-connect-detail">{item.availability.detail}</p>
        <ul className="v19-connect-ops">
          {item.operations.map((op) => <li key={op}><i data-tone={op === "change" ? "amber" : "green"} />{OPS[op]}</li>)}
          <li><i data-tone="blue" />Every use is recorded in the audit history</li>
        </ul>
        <Link href={item.availability.href} className="v19-connect-link">Read the {item.name} setup <span aria-hidden="true">↗</span></Link>
      </div>
    </div>
  );
}
