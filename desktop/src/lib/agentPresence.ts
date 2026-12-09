// The Agent's own voice on the launch screen and while it works. Pure, so the wording is tested
// without rendering the view. The Agent speaks in the first person, says plainly that it is an AI,
// and promises only what the product does: it keeps working until the request is done or a
// decision is the person's to make.

/** The person's first name from the name they signed in with, or null when there is none to use. */
export function presenceFirstName(displayName: string | null | undefined): string | null {
  const first = (displayName ?? "").trim().split(/\s+/)[0] ?? "";
  // An email address or a handle is not a name to greet someone by.
  if (!first || first.length > 24 || !/^\p{L}[\p{L}'’-]*$/u.test(first)) return null;
  return first;
}

/** "Good morning, Samir." — a greeting by name when the name is known. */
export function presenceGreeting(now: Date, displayName?: string | null): string {
  const hour = now.getHours();
  const part = hour < 5 ? "Working late" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const name = presenceFirstName(displayName);
  return name ? `${part}, ${name}.` : `${part}.`;
}

export function presenceTitle(mode: string): string {
  return mode === "build" ? "What should we build?" : "What can I take care of?";
}

/** One short paragraph: who is here, what it will do, and where the person's decision comes in. */
export function presenceLede(mode: string): string {
  return mode === "build"
    ? "I'm V19's AI agent. Tell me what to build or attach files, and I'll stay on it: I work on my own v19/ branch and show each file as I write it. Merging, staging and production wait for your approval."
    : "I'm V19's AI agent. Tell me what you need and I'll stay on it until it's done or it needs your decision. Any change comes back to you as a proposal to approve first.";
}

/** After this long without an answer the working line says the Agent is still there. */
export const PRESENCE_STILL_AFTER_SECONDS = 20;

export type PresenceWork = { building?: boolean; answering?: boolean; looking?: boolean; elapsedSeconds: number };

/** The line beside the mark while a request runs, in the Agent's own words. */
export function presenceWorkingLine(work: PresenceWork): string {
  if (work.building) return "I'm building it";
  if (work.answering) return "I'm writing my answer";
  const still = work.elapsedSeconds >= PRESENCE_STILL_AFTER_SECONDS;
  if (work.looking) return still ? "Still looking into it" : "I'm looking into it";
  return still ? "Still on it" : "I'm on it";
}

/** The head of the steps card: "I'm looking into it" needs no second "Working". */
export function presenceStepsHead(elapsedSeconds: number): string {
  return elapsedSeconds >= PRESENCE_STILL_AFTER_SECONDS ? "Still on it" : "On it";
}
