"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  AGENT_STEPS,
  DEMO_BRANCH,
  DEMO_DIFF,
  DEMO_PROMPT,
  DEMO_REPO,
  DEMO_TABS,
  DEMO_WORKSPACE,
  PIPELINE,
  RECEIPT_DIGEST,
  type DemoTab,
} from "./demoScript";

type Approval = "none" | "requested" | "refused" | "approved" | "deployed";

const TAB_LABEL: Record<DemoTab, string> = { home: "Home", deployments: "Deployments", agent: "Agent" };
const TYPE_MS = 1500;
const STEP_MS = 800;

/**
 * Interactive, in-page V19 demo: the real app's top bar, page tabs, Agent Build mode and the
 * two-person production approval. Sample data only. No network request, account or provider.
 *
 * Server render and reduced motion show the finished Agent session, so it is readable without
 * JavaScript. With motion allowed the session types itself once when it scrolls into view,
 * pauses off screen and stops for good as soon as the visitor clicks anything.
 */
export function HeroAppDemo({ initialTab = "agent", autoplay = true, initialApproval = "none" }: { initialTab?: DemoTab; autoplay?: boolean; initialApproval?: "none" | "requested" }) {
  const root = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<DemoTab>(initialTab);
  const [typed, setTyped] = useState(DEMO_PROMPT.length);
  const [steps, setSteps] = useState(AGENT_STEPS.length);
  const [approval, setApproval] = useState<Approval>(initialApproval);
  const [showDiff, setShowDiff] = useState(false);
  const [status, setStatus] = useState("");
  const [playing, setPlaying] = useState(false);
  const userActed = useRef(false);

  // One finite autoplay pass. Timers stop when hidden, off screen or once the visitor acts.
  useEffect(() => {
    if (!autoplay || typeof window === "undefined" || typeof window.matchMedia !== "function" || typeof IntersectionObserver === "undefined") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (media.matches) return;
    let elapsed = 0;
    let last = 0;
    let timer: number | undefined;
    let visible = false;
    let done = false;
    let alive = true;
    const total = TYPE_MS + STEP_MS * AGENT_STEPS.length;
    const paint = () => {
      const t = Math.min(elapsed, total);
      setTyped(Math.min(DEMO_PROMPT.length, Math.floor((t / TYPE_MS) * DEMO_PROMPT.length)));
      setSteps(t < TYPE_MS ? 0 : Math.min(AGENT_STEPS.length, Math.floor((t - TYPE_MS) / STEP_MS) + 1));
    };
    const stop = () => { if (timer !== undefined) { window.clearInterval(timer); timer = undefined; } setPlaying(false); };
    const finish = () => { done = true; elapsed = total; stop(); paint(); };
    const sync = () => {
      if (!alive) return;
      if (userActed.current || media.matches) { finish(); return; }
      if (done || !visible || document.hidden) { stop(); return; }
      if (timer !== undefined) return;
      last = performance.now();
      setPlaying(true);
      timer = window.setInterval(() => {
        const now = performance.now();
        elapsed += now - last;
        last = now;
        paint();
        if (elapsed >= total) { done = true; stop(); }
      }, 50);
    };
    elapsed = 0;
    paint();
    const observer = new IntersectionObserver((entries) => { visible = !!entries[0]?.isIntersecting; sync(); }, { threshold: 0.25 });
    if (root.current) observer.observe(root.current);
    media.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    return () => { alive = false; stop(); observer.disconnect(); media.removeEventListener("change", sync); document.removeEventListener("visibilitychange", sync); };
  }, [autoplay]);

  const act = useCallback(() => {
    if (!userActed.current) {
      userActed.current = true;
      setTyped(DEMO_PROMPT.length);
      setSteps(AGENT_STEPS.length);
      setPlaying(false);
    }
  }, []);

  // Production deploy finishes a moment after the second person approves.
  useEffect(() => {
    if (approval !== "approved") return;
    const t = window.setTimeout(() => { setApproval("deployed"); setStatus("Production deploy finished. Health checks passed and a receipt was recorded."); }, 1400);
    return () => window.clearTimeout(t);
  }, [approval]);

  const go = (next: DemoTab) => { act(); setTab(next); };
  const requestApproval = () => { act(); setApproval("requested"); setStatus("Approval requested. It now waits in Deployments for a second person."); };
  const approveSelf = () => { act(); setApproval("refused"); setStatus("Refused: you asked for this deploy, so you cannot approve it."); };
  const approveOther = () => { act(); setApproval("approved"); setStatus("Approved by Priya Shah, admin. Deploying to production."); };
  const reset = () => { act(); setApproval("none"); setShowDiff(false); setTab("agent"); setStatus("Demo reset."); };

  const waiting = approval === "requested" || approval === "refused";
  const needsCount = waiting ? 1 : 0;
  const agentDone = steps >= AGENT_STEPS.length;

  return (
    <div ref={root} className="v19demo" data-tab={tab} data-playing={playing}>
      <div className="v19demo-chrome" aria-hidden="true"><span /><span /><span /></div>
      <header className="v19demo-top">
        <span className="v19demo-menu" aria-hidden="true">☰</span>
        <img src="/brand/v19-mark.svg" alt="" width={22} height={18} className="v19demo-mark" />
        <p className="v19demo-crumb"><span>{DEMO_WORKSPACE}</span><span aria-hidden="true">/</span><strong>{TAB_LABEL[tab]}</strong></p>
        <span className="v19demo-search" aria-hidden="true">Search or run a command <kbd>⌘K</kbd></span>
        <button type="button" className="v19demo-bell" onClick={() => go(needsCount ? "deployments" : "home")} aria-label={needsCount ? `Needs you: ${needsCount}` : "Needs you: nothing waiting"}>
          <BellIcon />{needsCount > 0 && <span className="v19demo-count">{needsCount}</span>}
        </button>
        <span className="v19demo-avatar" aria-hidden="true">SR</span>
      </header>
      <nav className="v19demo-tabs" aria-label="Demo pages">
        {DEMO_TABS.map((t) => t.id ? (
          <button key={t.label} type="button" aria-current={tab === t.id ? "page" : undefined} onClick={() => go(t.id as DemoTab)}>
            {t.label}{t.id === "deployments" && needsCount > 0 && <span className="v19demo-count">{needsCount}</span>}
          </button>
        ) : <span key={t.label} className="v19demo-tab-off">{t.label}</span>)}
      </nav>

      <div className="v19demo-body">
        {tab === "agent" && (
          <div className="v19demo-agent">
            <section className="v19demo-chat" aria-label="Agent conversation">
              <div className="v19demo-mode"><span className="v19demo-dot" />Build mode<span className="v19demo-muted">· dev branches free, production gated</span></div>
              <div className="v19demo-prompt"><p>{DEMO_PROMPT.slice(0, typed)}{typed < DEMO_PROMPT.length && <span className="v19demo-caret" aria-hidden="true" />}</p></div>
              <ol className="v19demo-steps">
                {AGENT_STEPS.slice(0, steps).map((s) => (
                  <li key={s.id} data-kind={s.kind} className="v19demo-step">
                    <span className="v19demo-step-icon" aria-hidden="true">{s.kind === "free" ? "✓" : "⏸"}</span>
                    <div>
                      <p>{s.title}</p>
                      <span>{s.detail}</span>
                      {s.kind === "gated" && (
                        <div className="v19demo-gate">
                          {approval === "none" && <button type="button" className="v19demo-primary" onClick={requestApproval}>Request approval</button>}
                          {approval !== "none" && approval !== "deployed" && <button type="button" className="v19demo-primary" onClick={() => go("deployments")}>Open in Deployments</button>}
                          {approval === "deployed" && <span className="v19demo-ok">Shipped · receipt recorded</span>}
                          <button type="button" className="v19demo-ghost" onClick={() => { act(); setShowDiff((v) => !v); }} aria-expanded={showDiff}>{showDiff ? "Hide diff" : "View diff"}</button>
                        </div>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
              <div className="v19demo-composer" aria-hidden="true">Ask anything, or build on a branch… <span>Frontier model · credits</span></div>
            </section>
            <aside className="v19demo-side" aria-label="Change details">
              {showDiff ? (
                <>
                  <p className="v19demo-label">src/webhooks/stripe.ts</p>
                  <pre className="v19demo-diff">{DEMO_DIFF.map((l, i) => <span key={i} data-sign={l.sign}>{l.sign} {l.text}{"\n"}</span>)}</pre>
                </>
              ) : (
                <>
                  <p className="v19demo-label">Change</p>
                  <dl className="v19demo-facts">
                    <div><dt>Repository</dt><dd>{DEMO_REPO}</dd></div>
                    <div><dt>Branch</dt><dd>{steps >= 2 ? DEMO_BRANCH : "—"}</dd></div>
                    <div><dt>Pull request</dt><dd>{steps >= 5 ? "#214 · checks passed" : "—"}</dd></div>
                    <div><dt>Production</dt><dd>{approval === "deployed" ? "Healthy" : waiting ? "Waiting for approval" : agentDone ? "Needs approval" : "—"}</dd></div>
                  </dl>
                  <p className="v19demo-note">The Agent never approves its own work. Neither can you.</p>
                </>
              )}
            </aside>
          </div>
        )}

        {tab === "deployments" && (
          <div className="v19demo-deploy">
            <h3>Deployments</h3>
            <div className="v19demo-needs">
              <p className="v19demo-needs-title">Needs you <span>{needsCount}</span></p>
              {waiting ? (
                <div className="v19demo-needs-row" data-tone="amber">
                  <div><p>Deploy {DEMO_REPO} #214 to production</p><span>Requested by Sam Rivera through the Agent · Two people required</span></div>
                </div>
              ) : <p className="v19demo-muted v19demo-needs-empty">{approval === "deployed" ? "All clear. Production is healthy." : "Nothing waiting. Ask the Agent to ship a change to see an approval here."}</p>}
            </div>
            <ol className="v19demo-pipeline" aria-label="Environments">
              {PIPELINE.map((p) => {
                const prod = p.env === "Production";
                const tone = !prod ? "green" : approval === "deployed" ? "green" : approval === "approved" ? "blue" : waiting ? "amber" : "idle";
                const note = !prod ? p.note : approval === "deployed" ? "Healthy · receipt recorded" : approval === "approved" ? "Deploying…" : waiting ? p.note : "Not requested";
                return <li key={p.env} data-tone={tone}><span className="v19demo-env-dot" /><p>{p.env}</p><span>{note}</span></li>;
              })}
            </ol>
            {(waiting || approval === "approved" || approval === "deployed") && (
              <div className="v19demo-approval">
                {waiting && (
                  <>
                    <p className="v19demo-label">Approve production deploy</p>
                    <div className="v19demo-gate">
                      <button type="button" className="v19demo-ghost" onClick={approveSelf}>Approve as Sam (you)</button>
                      <button type="button" className="v19demo-primary" onClick={approveOther}>Approve as Priya Shah · admin</button>
                    </div>
                    {approval === "refused" && <p className="v19demo-refused" role="note">Refused. You requested this deploy, so a different owner or admin must approve it.</p>}
                  </>
                )}
                {approval === "approved" && <p className="v19demo-muted">Approved by Priya Shah. Deploying to production…</p>}
                {approval === "deployed" && (
                  <div className="v19demo-receipt">
                    <p className="v19demo-label">Receipt</p>
                    <dl className="v19demo-facts">
                      <div><dt>Requested</dt><dd>Sam Rivera (Agent)</dd></div>
                      <div><dt>Approved</dt><dd>Priya Shah · admin</dd></div>
                      <div><dt>Checks</dt><dd>Tests, scan, smoke · passed</dd></div>
                      <div><dt>Digest</dt><dd><code>{RECEIPT_DIGEST}</code></dd></div>
                    </dl>
                    <button type="button" className="v19demo-ghost" onClick={reset}>Replay the demo</button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "home" && (
          <div className="v19demo-home">
            <h3>Good morning, Sam.</h3>
            <p className="v19demo-muted">Your workspace, ready for the next change.</p>
            <div className="v19demo-home-grid">
              <div className="v19demo-card">
                <p className="v19demo-label">Needs you</p>
                {waiting ? <button type="button" className="v19demo-link-row" onClick={() => go("deployments")}><span className="v19demo-env-dot" data-tone="amber" />1 approval waiting · payments-api #214</button> : <p className="v19demo-muted">Nothing waiting on you.</p>}
              </div>
              <div className="v19demo-card">
                <p className="v19demo-label">Recent</p>
                <ul className="v19demo-recent">
                  {approval === "deployed" && <li><span data-tone="green" className="v19demo-env-dot" />payments-api shipped to production</li>}
                  <li><span data-tone="green" className="v19demo-env-dot" />claims-portal deployed to staging</li>
                  <li><span data-tone="blue" className="v19demo-env-dot" />Agent opened PR #214</li>
                  <li><span data-tone="red" className="v19demo-env-dot" />ledger-sync smoke test failed, rolled back</li>
                </ul>
              </div>
            </div>
            <button type="button" className="v19demo-ask" onClick={() => go("agent")}>Ask V19 or describe a change… <span>Open Agent →</span></button>
          </div>
        )}
      </div>
      <p className="sr-only" aria-live="polite">{status}</p>
    </div>
  );
}

function BellIcon() {
  return <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M5 8a5 5 0 0 1 10 0c0 4 1.5 5.5 1.5 5.5h-13S5 12 5 8Z" /><path d="M8.5 16.5a1.6 1.6 0 0 0 3 0" /></svg>;
}
