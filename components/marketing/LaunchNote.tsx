"use client";
import { useEffect, useState } from "react";

/** Product Hunt launch: Wednesday 9 December 2026, 12:01 AM Pacific. */
export const LAUNCH_AT = Date.parse("2026-12-09T08:01:00Z");
export const LAUNCH_NOTE_ENDS = LAUNCH_AT + 7 * 24 * 60 * 60 * 1000;

export type LaunchNoteState = "before" | "live" | "over";
export function launchNoteState(now: number): LaunchNoteState {
  if (now >= LAUNCH_NOTE_ENDS) return "over";
  return now >= LAUNCH_AT ? "live" : "before";
}

const COPY = {
  before: { text: "Launching on Product Hunt", when: " this Wednesday", action: "Get notified", href: "https://www.producthunt.com/products/v19/v19/prelaunch" },
  live: { text: "V19 is live on Product Hunt", when: "", action: "See the launch", href: "https://www.producthunt.com/products/v19" },
} as const;

/**
 * One quiet line above the homepage headline around the Product Hunt launch.
 * It picks its wording from the visitor's clock after the page loads, so a
 * page built before launch still says the right thing on launch day, and it
 * removes itself a week after.
 */
export function LaunchNote() {
  const [state, setState] = useState<LaunchNoteState | null>(null);
  useEffect(() => { setState(launchNoteState(Date.now())); }, []);
  if (state === "over") return null;
  const copy = state ? COPY[state] : null;
  return (
    <p className="craft-launch-note" data-ready={copy ? "true" : "false"}>
      {copy && (
        <a href={copy.href} target="_blank" rel="noopener noreferrer">
          <i aria-hidden="true" />
          <span>{copy.text}{copy.when && <em>{copy.when}</em>}</span>
          <b>{copy.action}</b>
        </a>
      )}
    </p>
  );
}
