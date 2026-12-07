import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Navigation } from "../../components/Navigation";
import { Footer } from "../../components/Footer";
import { ACCESSIBILITY_CRITERIA, ACCESSIBILITY_REVIEWED, ACCESSIBILITY_SHORTCUTS, type ConformanceLevel } from "@/lib/a11y/accessibilityStatement";

import { ReadingContents } from "@/components/marketing/ReadingContents";
export const metadata: Metadata = {
  title: "Accessibility",
  description: "How V19 meets WCAG 2.2 Level AA today, what is still partial, the keyboard shortcuts in every V19 surface, and how to report a barrier.",
  alternates: { canonical: "/accessibility" },
};

const levelStyle: Record<ConformanceLevel, string> = {
  "Supports": "border-emerald-400/30 text-emerald-200",
  "Partially supports": "border-amber-400/30 text-amber-200",
  "Not evaluated": "border-white/15 text-zinc-300",
};

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section id={id} aria-labelledby={`${id}-title`} className="mb-12"><h2 id={`${id}-title`} className="mb-4 text-2xl font-semibold text-white">{title}</h2>{children}</section>;
}
const P = ({ children }: { children: ReactNode }) => <p className="mb-3 leading-relaxed text-zinc-300">{children}</p>;

export default function AccessibilityPage() {
  const reviewed = new Date(`${ACCESSIBILITY_REVIEWED}T12:00:00Z`).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
  return (
    <div className="axiom-canvas public-reading-page min-h-screen text-white">
      <Navigation />
      <main id="main-content" className="mx-auto max-w-5xl px-6 pb-16 pt-32 md:px-10">
        <div className="public-reading-content">
          <header className="mb-12">
            <h1 className="mb-4 text-4xl font-bold md:text-5xl">Accessibility</h1>
            <p className="mb-2 text-lg text-zinc-300">V19 should work for people who use a keyboard, a screen reader, magnification, speech input or reduced motion.</p>
            <p className="text-sm text-zinc-400">Last reviewed <time dateTime={ACCESSIBILITY_REVIEWED}>{reviewed}</time>. This is a self-assessment, not a third-party audit.</p>
          </header>

          <Section id="summary" title="Conformance summary">
            <P>Standard: Web Content Accessibility Guidelines (WCAG) 2.2, Level AA.</P>
            <P>Status: <strong className="text-white">partially conforms</strong>. Some parts of the content do not yet fully meet the standard. The table below says which criteria we support today and which are still partial, in the style of a Voluntary Product Accessibility Template (VPAT) summary.</P>
            <P>Scope: this website (visionxixlabs.com), the V19 web workspace (Control, at /control) and the V19 desktop app for macOS and Windows. Third-party pages we link to, such as payment checkout and identity-provider sign-in, are outside this scope.</P>
          </Section>

          <Section id="testing" title="How we test">
            <ul className="mb-3 ml-5 list-disc space-y-2 text-zinc-300">
              <li>Automated axe-core checks (WCAG 2.0, 2.1 and 2.2 A and AA rules) run on every pull request against the site and workspace command menus, the workspace shell, the desktop command menu and this page.</li>
              <li>Every text color token on the dark canvases of the website, the web workspace and the desktop app is checked for a 4.5:1 contrast ratio on every pull request.</li>
              <li>Manual keyboard-only checks of navigation, skip links and the command menus on each surface.</li>
            </ul>
            <P>We have not yet run a full manual screen-reader pass (VoiceOver, NVDA or JAWS) or an audit by an independent accessibility firm. When we do, this page will say so.</P>
          </Section>

          <Section id="criteria" title="WCAG 2.2 criteria">
            <div className="overflow-x-auto rounded-lg border border-white/10">
              <table className="w-full min-w-[640px] text-left text-sm">
                <caption className="sr-only">Conformance level for each WCAG 2.2 criterion we report on</caption>
                <thead className="bg-white/4 text-xs uppercase tracking-wide text-zinc-300">
                  <tr><th scope="col" className="px-4 py-3">Criterion</th><th scope="col" className="px-4 py-3">Level</th><th scope="col" className="px-4 py-3">Status</th><th scope="col" className="px-4 py-3">Remarks</th></tr>
                </thead>
                <tbody>
                  {ACCESSIBILITY_CRITERIA.map(row => <tr key={row.id} className="border-t border-white/8 align-top">
                    <th scope="row" className="px-4 py-3 font-medium text-white">{row.id} {row.name}</th>
                    <td className="px-4 py-3 text-zinc-300">{row.level}</td>
                    <td className="px-4 py-3"><span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${levelStyle[row.status]}`}>{row.status}</span></td>
                    <td className="px-4 py-3 text-zinc-300">{row.remarks}</td>
                  </tr>)}
                </tbody>
              </table>
            </div>
          </Section>

          <Section id="keyboard" title="Keyboard shortcuts">
            <P>Every core flow works from the keyboard. These shortcuts make the common ones faster. On Windows, use Ctrl in place of ⌘.</P>
            {ACCESSIBILITY_SHORTCUTS.map(group => <div key={group.surface} className="mb-6">
              <h3 className="mb-2 text-lg font-medium text-white">{group.surface}</h3>
              <table className="w-full text-sm">
                <caption className="sr-only">{group.surface} keyboard shortcuts</caption>
                <thead><tr><th scope="col" className="w-48 pb-2 text-left text-xs font-medium text-zinc-400">Keys</th><th scope="col" className="pb-2 text-left text-xs font-medium text-zinc-400">Action</th></tr></thead>
                <tbody className="text-zinc-300">{group.shortcuts.map(([keys, action]) => <tr key={keys} className="border-t border-white/8"><td className="py-2 pr-4 font-mono text-[13px] text-zinc-100">{keys}</td><td className="py-2">{action}</td></tr>)}</tbody>
              </table>
            </div>)}
            <P>The single-key shortcuts in the web workspace (? and g followed by a letter) can be turned off from its keyboard shortcuts list, so they never clash with speech input or switch devices.</P>
          </Section>

          <Section id="limitations" title="Known limitations">
            <ul className="mb-3 ml-5 list-disc space-y-2 text-zinc-300">
              <li>Visual pipeline maps, dependency graphs and timelines show their information as graphics first. The same runs, steps and statuses are listed as text on the same screen, but the graphics themselves are not fully described to screen readers yet.</li>
              <li>Some wide tables and run maps scroll sideways on narrow screens instead of reflowing.</li>
              <li>Text placed over product screenshots and decorative gradients on marketing pages has not been checked for contrast in every case.</li>
              <li>Some older settings screens do not yet announce every status change to screen readers.</li>
            </ul>
          </Section>

          <Section id="feedback" title="Report a barrier">
            <P>If something in V19 is hard or impossible to use with your setup, email <a className="text-white underline underline-offset-4" href="mailto:support@visionxixlabs.com?subject=Accessibility%20barrier">support@visionxixlabs.com</a> with the page or screen, what you were trying to do and the assistive technology you use. We read every report, and we can send the information you need in another format.</P>
          </Section>
        </div>
        <ReadingContents />
      </main>
      <Footer />
    </div>
  );
}
