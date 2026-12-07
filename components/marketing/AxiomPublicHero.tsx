import Link from "next/link";
import { Fragment } from "react";
import { HeroAppDemo } from "./v19demo/HeroAppDemo";
import { DemoStage } from "./v19demo/DemoStage";
import { LaunchNote } from "./LaunchNote";

/** Homepage hero: headline plus the interactive, in-page V19 demo (sample data, nothing runs). */
export function AxiomPublicHero() {
  return <section className="public-home-hero" aria-labelledby="public-home-title">
    <LaunchNote />
    <header className="public-home-intro">
      <h1 id="public-home-title" className="v19-words">{"Change safety for regulated teams.".split(" ").map((w, i) => <Fragment key={w}>{i > 0 && " "}<span style={{ ["--i" as string]: i }}>{w}</span></Fragment>)}</h1>
      <p>One system for every production change, in place of the deploy tool, the change tickets and the approval rules you stitched together. V19 gates each deploy, ties the approval to exactly what shipped, and checks your cloud&apos;s own audit log for the changes nobody approved. Built for teams that answer to auditors. Free to start.</p>
      <div className="public-home-actions">
        <Link className="orbit-primary" href="/download">Download V19</Link>
        <Link className="orbit-secondary" href="/product">Explore V19</Link>
      </div>
    </header>
    <DemoStage chips><HeroAppDemo /></DemoStage>
    <p className="public-home-availability">What you can do depends on your installed version and your workspace permissions. <Link href="/security">Assess security boundaries</Link>{" · "}<Link href="/docs/approval-workflow">Read the approval workflow</Link>.</p>
  </section>;
}
