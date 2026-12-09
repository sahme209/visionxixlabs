/**
 * Reads one public status record (an incident or a maintenance window) and keeps "not there"
 * apart from "could not be read". A failed read must never answer 404: an open incident page
 * re-reads itself every minute, and a brief database error would otherwise replace it with
 * "not found", as if the incident had been removed. Pure apart from the given finder.
 */

export type StatusRecordRead<T> =
  | { readonly kind: "found"; readonly record: T }
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" };

/** Public ids are short and URL-safe; anything else is never looked up. */
export const STATUS_RECORD_ID = /^[A-Za-z0-9_-]{1,64}$/;

export async function readStatusRecord<T>(id: string, find: (id: string) => Promise<T | null>): Promise<StatusRecordRead<T>> {
  if (!STATUS_RECORD_ID.test(id)) return { kind: "missing" };
  try {
    const record = await find(id);
    return record ? { kind: "found", record } : { kind: "missing" };
  } catch {
    return { kind: "unreadable" };
  }
}

export type StatusRecordKind = "incident" | "maintenance";

/** Plain words for a record V19 could not read; never says it is gone. */
export function unreadableRecordText(kind: StatusRecordKind): { readonly title: string; readonly body: string } {
  const noun = kind === "incident" ? "incident" : "maintenance window";
  return {
    title: `This ${noun} couldn't be read right now`,
    body: `V19 could not read this ${noun} from its records for a moment. That does not mean it was removed. This page tries again every minute while it is open, and the status page and incident feed show the latest.`,
  };
}
