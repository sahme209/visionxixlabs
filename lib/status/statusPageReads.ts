/**
 * What the public /status page could not read on this request. The page reads three things
 * apart: the live checks (the headline and components), the incident history and the
 * maintenance windows. A failed read of the last two must never look like "nothing to report":
 * a hidden open incident or an empty "no incidents" line is a false all-clear. Pure, no I/O.
 */

export type StatusPagePart = "incidents" | "maintenance";

const PART_TEXT: Record<StatusPagePart, string> = {
  incidents: "open and past incidents",
  maintenance: "scheduled maintenance",
};

/** The parts that failed to read, in page order. `null` from a loader means the read failed. */
export function unreadStatusParts(reads: { readonly incidents: unknown; readonly maintenance: unknown }): StatusPagePart[] {
  const parts: StatusPagePart[] = [];
  if (reads.incidents === null) parts.push("incidents");
  if (reads.maintenance === null) parts.push("maintenance");
  return parts;
}

/** One plain sentence for the top of the page, or null when everything was read. */
export function unreadStatusNote(parts: ReadonlyArray<StatusPagePart>): string | null {
  if (!parts.length) return null;
  const list = parts.map((p) => PART_TEXT[p]);
  const what = list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
  return `V19 couldn't read ${what} right now, so this page may be missing some. That does not mean there are none. The component checks below are current, and this page tries again every minute while it is open.`;
}

/** The line under "Past incidents" when the history read failed, instead of "no incidents". */
export const PAST_INCIDENTS_UNREAD = "Past incidents couldn't be read right now. The incident feed and the CSV below show them once the read works again.";
