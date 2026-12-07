/**
 * Which Reach picture this browser tab showed for each approval (cockpit only). The picture and the
 * decision buttons are separate components on the same page, so the picture notes the digest here and the
 * buttons send it with the decision; the server records whether it matches (lib/reach/reachStore.ts).
 */
const seen = new Map<string, string>();

export function noteReachSeen(subjectId: string, digest: string): void { seen.set(subjectId, digest); }
export function reachSeenFor(subjectId: string): string | undefined { return seen.get(subjectId); }
