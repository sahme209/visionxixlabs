"use client";
/**
 * Each environment's recent releases on one line from the oldest shown to now: the live one ringed, failures and
 * rollbacks marked, a gradual rollout half-filled. A mark is a button that opens that deployment below; the outcome is
 * in its name, so nothing depends on color alone.
 */
import { useEffect, useState } from "react";
import { releaseTrack, type TrackOutcome } from "@/lib/hosting/hostingDisplay";
import { shortSha, timeAgo } from "./hostingUi";

const OUTCOME: Record<TrackOutcome, string> = { live: "live now", replaced: "ran, then replaced", failed: "failed", rolled_back: "rolled back", rolling: "rolling out gradually", working: "deploying now" };

export interface TrackRelease { id: string; environmentId: string | null; createdAt: string; status: string; commitSha: string; branch: string | null; canary?: { state: string } | null }

export function ReleaseTracks({ environments, releases, currentIds, selected, onSelect }: {
  environments: Array<{ environmentId: string; environmentName: string }>; releases: TrackRelease[]; currentIds: Set<string>;
  selected: string | null; onSelect: (id: string) => void;
}) {
  // "Now" moves on its own so the right end of the line stays true between refreshes.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const rows = environments.map((env) => {
    const mine = releases.filter((r) => r.environmentId === env.environmentId);
    const byId = new Map(mine.map((r) => [r.id, r]));
    const track = releaseTrack(mine.map((r) => ({ id: r.id, createdAt: r.createdAt, status: r.status, current: currentIds.has(r.id), canaryState: r.canary?.state ?? null })), now);
    return { env, byId, track };
  }).filter((row) => row.track.marks.length > 0);
  if (!rows.length) return null;
  return (
    <section className="hosting-tracks" aria-label="Releases over time by environment">
      {rows.map(({ env, byId, track }) => (
        <div key={env.environmentId} className="hosting-track-row">
          <span className="hosting-eyebrow">{env.environmentName}</span>
          <ol className="hosting-track" aria-label={`${env.environmentName} releases, oldest first`}>
            {track.marks.map((m) => {
              const r = byId.get(m.id)!;
              const label = `${shortSha(r.commitSha)}${r.branch ? ` from ${r.branch}` : ""}, ${OUTCOME[m.outcome]}, ${timeAgo(r.createdAt, now)}`;
              return (
                <li key={m.id} style={{ left: `${m.x}%` }}>
                  <button type="button" data-outcome={m.outcome} aria-pressed={selected === m.id} aria-label={label} data-tip={label} onClick={() => onSelect(m.id)} />
                </li>
              );
            })}
          </ol>
          <span className="hosting-track-ends" aria-hidden><span>{track.from ? timeAgo(new Date(track.from), now) : ""}</span><span>now</span></span>
        </div>
      ))}
    </section>
  );
}
