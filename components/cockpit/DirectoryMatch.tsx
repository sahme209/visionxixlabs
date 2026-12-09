/**
 * Directory match on Members → People (managers only): does the member list agree with the company
 * directory that provisions it over SCIM? Rules in lib/iam/directoryMatch.ts; only the first finding's
 * step is filled, the rest stay quiet. Each step goes to that person's row on this page.
 */
import "@/lib/iam/directoryMatch.css";
import type { DirectoryMatchScene, DmFinding } from "@/lib/iam/directoryMatch";

const ACTION: Record<DmFinding["action"], string> = { remove: "Remove access", role: "Set their role", check: "Review" };
const SHOWN = 6;

export function DirectoryMatch({ scene }: { scene: DirectoryMatchScene }) {
  if (!scene.inUse) return null;
  const tone = scene.findings.some((f) => f.tone === "bad") ? "bad" : scene.findings.length ? "wait" : "ok";
  const item = (f: DmFinding, primary: boolean) => (
    <li key={`${f.kind}-${f.memberId}`} className="dm-item" data-tone={f.tone}>
      <div className="dm-text">
        <p className="dm-title">{f.title}</p>
        <p className="dm-detail">{f.detail}</p>
      </div>
      <a className="dm-act" data-primary={primary} href={`#member-${f.memberId}`}>{ACTION[f.action]}</a>
    </li>
  );
  const shown = scene.findings.slice(0, SHOWN);
  const rest = scene.findings.slice(SHOWN);
  return (
    <section className="dm" data-tone={tone} aria-labelledby="directory-match-heading" id="directory-match">
      <span className="dm-eyebrow">Directory match</span>
      <h2 id="directory-match-heading" className="dm-headline">{scene.headline}</h2>
      <p className="dm-sub">{scene.sub}</p>
      {shown.length > 0 && <ul className="dm-list">{shown.map((f, i) => item(f, i === 0))}</ul>}
      {rest.length > 0 && (
        <details className="dm-more">
          <summary>Show {rest.length} more</summary>
          <ul className="dm-list">{rest.map((f) => item(f, false))}</ul>
        </details>
      )}
    </section>
  );
}
