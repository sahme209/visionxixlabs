"use client";

import "@/lib/iam/accessMap.css";
import { useMemo, useState } from "react";
import { buildAccessMap, POWER_CAPABILITIES, type AccessMapInput, type AmNeed } from "@/lib/iam/accessMap";
import { useLine } from "@/lib/iam/unusedAccess";

type Pick = { kind: "cell"; memberId: string; capabilityId: string } | { kind: "column"; capabilityId: string } | null;

const RESULT_WORD = { role: "Can", elevated: "Can, for now", removed: "Can't (removed)", none: "Can't" } as const;
function needAction(n: AmNeed): { label: string; href: string } | null {
  switch (n.kind) {
    case "break_glass": return { label: "Review break-glass", href: "/control/access?tab=history" };
    case "elevated_power": return { label: "See time-limited access", href: "/control/access?tab=history" };
    case "wide_bypass": return { label: "Review admins", href: "/control/members" };
    case "unused_access": return { label: "Preview the change", href: `#member-${n.memberId}` };
    case "custom_role_no_effect": return { label: "Edit custom roles", href: "#custom-roles-heading" };
  }
}

function when(iso: string): string {
  return iso.slice(11, 16) + " UTC";
}

/** Members → Roles: everyone's effective access as one map, each dot one press from its reason. */
export function AccessMap(props: Omit<AccessMapInput, "now"> & { now: string }) {
  const now = Date.parse(props.now);
  const scene = useMemo(() => buildAccessMap({ ...props, now: Date.parse(props.now) }), [props]);
  const [pick, setPick] = useState<Pick>(() => scene.needs[0] ? { kind: "cell", memberId: scene.needs[0].memberId, capabilityId: scene.needs[0].capabilityId } : null);
  const power = new Set<string>(POWER_CAPABILITIES);
  const capLabel = (id: string) => scene.capabilities.find((c) => c.id === id)?.label ?? id;

  const cell = pick?.kind === "cell" ? scene.rows.find((r) => r.member.id === pick.memberId)?.cells.find((c) => c.capabilityId === pick.capabilityId) : undefined;
  const cellRow = pick?.kind === "cell" ? scene.rows.find((r) => r.member.id === pick.memberId) : undefined;
  const colIdx = pick ? scene.capabilities.findIndex((c) => c.id === pick.capabilityId) : -1;

  return (
    <section className="am" aria-labelledby="access-map-heading">
      <div className="am-head">
        <div>
          <div className="am-eyebrow">Access map</div>
          <h2 id="access-map-heading" className="am-headline">{scene.headline}</h2>
          <p className="am-sub">{scene.sub}</p>
          {scene.caveat && <p className="am-caveat" role="status">{scene.caveat}</p>}
        </div>
        <div className="am-keys" aria-hidden="true">
          <span className="am-key"><span className="am-dot" data-state="role" data-power="true" />From their role</span>
          <span className="am-key"><span className="am-dot" data-state="elevated" />Time-limited</span>
          <span className="am-key"><span className="am-dot" data-state="removed" />Removed by custom role</span>
          {props.use && <span className="am-key"><span className="am-dot" data-state="role" data-unused="true" />No recorded use in 90 days</span>}
        </div>
      </div>
      <div className="am-body">
        <div className="am-grid-wrap" role="region" aria-label="Who can do what" tabIndex={0}>
          <table className="am-grid">
            <caption className="sr-only">Each person&apos;s effective access. Choose a dot to see why.</caption>
            <thead>
              <tr>
                <th scope="col"><span className="sr-only">Person</span></th>
                {scene.capabilities.map((c) => (
                  <th key={c.id} scope="col" className="am-col" data-selected={pick?.kind === "column" && pick.capabilityId === c.id}>
                    <button type="button" onClick={() => setPick({ kind: "column", capabilityId: c.id })} aria-label={`Who can ${c.label.toLowerCase()}: ${c.holders}`}>
                      <span className="am-col-name">{c.label}</span>
                      <span className="am-col-count">{c.holders}</span>
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {scene.rows.map((r) => (
                <tr key={r.member.id} data-selected={pick?.kind === "cell" && pick.memberId === r.member.id}>
                  <th scope="row" className="am-row-head">
                    <span className="am-row-name" title={r.member.label}>{r.member.self ? `${r.member.label} (you)` : r.member.label}</span>
                    <span className="am-row-role">{r.roleLabel}{r.member.customRole ? ` · ${r.member.customRole.name}` : ""}</span>
                  </th>
                  {r.cells.map((c) => {
                    const selected = pick?.kind === "cell" && pick.memberId === r.member.id && pick.capabilityId === c.capabilityId;
                    return (
                      <td key={c.capabilityId}>
                        <button type="button" className="am-cell" data-selected={selected} onClick={() => setPick({ kind: "cell", memberId: r.member.id, capabilityId: c.capabilityId })}
                          aria-label={`${r.member.label}, ${capLabel(c.capabilityId)}: ${RESULT_WORD[c.state]}${c.unused ? ", no recorded use in 90 days" : ""}`} aria-pressed={selected}>
                          <span className="am-dot" data-state={c.state} data-power={power.has(c.capabilityId)} data-bad={c.state === "elevated" && !!r.member.elevation?.breakGlass} data-unused={c.unused ? "true" : undefined} />
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="am-side">
          <div>
            <h3 className="am-side-title">Worth a look</h3>
            {scene.needs.length === 0 ? <p className="am-hint">Nothing unusual. Choose any dot to see why someone can or can&apos;t do something.</p> : (
              <ol className="am-needs">
                {scene.needs.map((n, i) => {
                  const act = needAction(n);
                  return (
                    <li key={`${n.kind}-${n.memberId}`} className="am-need" data-tone={n.tone}>
                      <span className="am-need-mark" aria-hidden="true" />
                      <div className="am-need-body">
                        <button type="button" className="am-need-title" onClick={() => setPick({ kind: "cell", memberId: n.memberId, capabilityId: n.capabilityId })}>{n.title}</button>
                        <span className="am-need-detail">{n.detail}</span>
                        {act && <a className={i === 0 ? "am-act" : "am-act am-act-quiet"} href={act.href}>{act.label}</a>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
          <div className="am-trace" aria-live="polite">
            {cell && cellRow ? (
              <>
                <h3 className="am-trace-title">Why {cellRow.member.label} {cell.can ? "can" : "can't"} {capLabel(cell.capabilityId).toLowerCase()}</h3>
                <ol className="am-steps">
                  {cell.steps.map((s) => (
                    <li key={s.layer} className="am-step" data-effect={s.effect}>
                      <span className="am-step-mark" aria-hidden="true" />
                      <div><div className="am-step-title">{s.title}</div><div className="am-step-detail">{s.detail}</div></div>
                    </li>
                  ))}
                </ol>
                <p className="am-result">{RESULT_WORD[cell.state]}</p>
                {cell.can && (() => { const line = useLine(cellRow.use, cell.capabilityId, now); return line ? <p className="am-after" data-unused={cell.unused ? "true" : undefined}>{line}</p> : null; })()}
                {cell.after && <p className="am-after">From {when(cell.after.at)}, when the elevation ends: {cell.after.can ? "can" : "can't"}.</p>}
              </>
            ) : pick?.kind === "column" && colIdx >= 0 ? (
              <>
                <h3 className="am-trace-title">Who can {scene.capabilities[colIdx].label.toLowerCase()}</h3>
                {scene.capabilities[colIdx].holders === 0 ? <p className="am-hint">Nobody.</p> : (
                  <ul className="am-who-list">
                    {scene.rows.filter((r) => r.cells[colIdx].can).map((r) => (
                      <li key={r.member.id}>
                        <button type="button" className="am-who" onClick={() => setPick({ kind: "cell", memberId: r.member.id, capabilityId: scene.capabilities[colIdx].id })}>
                          <span>{r.member.label}</span><span>{r.cells[colIdx].state === "elevated" ? `until ${when(r.member.elevation!.endsAt)}` : r.roleLabel}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            ) : <p className="am-hint">Choose a dot to see each layer that decides it, or a column to see who can do that.</p>}
          </div>
        </div>
      </div>
    </section>
  );
}
