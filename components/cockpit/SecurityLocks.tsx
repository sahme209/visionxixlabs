import "@/lib/security/locks.css";
import type { Lock, LocksScene } from "@/lib/security/locks";

const STATE_WORD: Record<Lock["state"], string> = { on: "closed", partial: "half closed", off: "open", unknown: "couldn't be read" };

function Glyph({ state }: { state: Lock["state"] }) {
  // Open locks lift the shackle; every other state keeps it down.
  const shackle = state === "off" ? "M5 9V5.5a4 4 0 0 1 8 0V4" : "M5 9V6.5a4 4 0 0 1 8 0V9";
  return (
    <svg className="lk-glyph" viewBox="0 0 18 20" aria-hidden="true">
      <path className="lk-shackle" d={shackle} />
      <rect className="lk-body-shape" x="2.75" y="9" width="12.5" height="9.5" rx="2" />
    </svg>
  );
}

/** Settings → Security: every lock at a glance, the ones worth closing next beside them. Server-rendered. */
export function SecurityLocks({ scene }: { scene: LocksScene }) {
  const nextIds = new Set(scene.next.map((l) => l.id));
  return (
    <section className="lk" aria-labelledby="locks-heading">
      <div className="lk-head">
        <div>
          <div className="lk-eyebrow">Locks</div>
          <h2 id="locks-heading" className="lk-headline">{scene.headline}</h2>
          <p className="lk-sub">{scene.sub}</p>
        </div>
        <div className="lk-meter" role="img" aria-label={`${scene.closed} of ${scene.total} closed`}>
          {scene.locks.map((l) => <i key={l.id} data-state={l.state} />)}
        </div>
      </div>
      <div className="lk-body">
        <ul className="lk-row">
          {scene.locks.map((l) => (
            <li key={l.id}>
              <a className="lk-tile" href={l.href} data-state={l.state} data-next={nextIds.has(l.id)} title={l.why}
                aria-label={`${l.label}: ${STATE_WORD[l.state]}. ${l.status}.`}>
                <Glyph state={l.state} />
                <span className="lk-label">{l.label}</span>
                <span className="lk-status">{l.state === "unknown" ? "Couldn't read just now" : l.status}</span>
              </a>
            </li>
          ))}
        </ul>
        <div className="lk-side">
          <h3 className="lk-side-title">Close next</h3>
          {scene.next.length === 0 ? <p className="lk-calm">Nothing to close.</p> : (
            <ol className="lk-needs">
              {scene.next.map((l, i) => (
                <li key={l.id} className="lk-need" data-state={l.state}>
                  <span className="lk-need-mark" aria-hidden="true" />
                  <div className="lk-need-body">
                    <span className="lk-need-title">{l.label}</span>
                    <span className="lk-need-detail">{l.why}</span>
                    <a className={i === 0 ? "lk-act" : "lk-act lk-act-quiet"} href={l.href}>{l.next}</a>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  );
}
