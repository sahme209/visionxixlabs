import Link from "next/link";
import type { ReactNode } from "react";

/** Painted backdrop, glow and caption around an interactive V19 demo. */
const CHIPS = [
  { tone: "green", title: "Checks passed", detail: "128 tests · 41s" },
  { tone: "amber", title: "Needs a second person", detail: "Production · payments-api" },
  { tone: "blue", title: "Receipt saved", detail: "sha256:9f2c41d0…e41a" },
] as const;

export function DemoStage({ children, caption, className = "", chips = false }: { children: ReactNode; caption?: ReactNode; className?: string; chips?: boolean }) {
  return (
    <figure className={`v19-hero-stage ${className}`}>
      <div className="v19-hero-canvas">
        <span className="v19-hero-hint" aria-hidden="true"><i />Interactive · click around</span>
        {children}
      </div>
      {chips && <div className="v19-chips" aria-hidden="true">
        {CHIPS.map((c, i) => <span key={c.title} className="v19-chip" data-tone={c.tone} data-i={i}><i /><b>{c.title}</b><small>{c.detail}</small></span>)}
      </div>}
      <figcaption className="v19-hero-caption">{caption ?? <>Interactive demo with sample data. Nothing is deployed and no account is used. <Link href="/demo">Explore the scripted tour</Link></>}</figcaption>
    </figure>
  );
}
