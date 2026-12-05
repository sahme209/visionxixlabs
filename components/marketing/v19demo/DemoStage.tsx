import Link from "next/link";
import type { ReactNode } from "react";

/** Painted backdrop, glow and caption around an interactive V19 demo. */
export function DemoStage({ children, caption, className = "" }: { children: ReactNode; caption?: ReactNode; className?: string }) {
  return (
    <figure className={`v19-hero-stage ${className}`}>
      <div className="v19-hero-canvas">
        <span className="v19-hero-hint" aria-hidden="true"><i />Interactive · click around</span>
        {children}
      </div>
      <figcaption className="v19-hero-caption">{caption ?? <>Interactive demo with sample data. Nothing is deployed and no account is used. <Link href="/demo">Explore the scripted tour</Link></>}</figcaption>
    </figure>
  );
}
