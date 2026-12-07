/**
 * Who can decide an Agent gateway request, said before anyone presses Approve.
 * Pure: mirrors the rules decideGatewayRequest enforces (owner/admin role, the environment's
 * approver group, the key's creator can't decide while another owner/admin exists, a second
 * approval must come from a different person). The server still enforces them; this only explains.
 */
export type DecideBlock = "needs_admin_role" | "not_in_approver_group" | "you_created_key" | "already_approved_by_you";

export interface DeciderFacts {
  /** Accepted owners and admins of the workspace. */
  admins: ReadonlyArray<{ userId: string; email: string | null; name: string | null }>;
  /** Email of the person who created the agent's API key (null when unknown). */
  keyCreatedBy: string | null;
  /** Member ids of the environment's approver group, when the request names an environment that has one. */
  approverGroup: ReadonlyArray<string> | null;
  /** Who gave the first of two approvals, when one is recorded. */
  firstApproverUserId: string | null;
}

export interface Viewer { userId: string; email: string | null; roles: ReadonlyArray<string> }

export interface WhoCanDecide {
  canDecide: boolean;
  block: DecideBlock | null;
  /** Names of the people who can decide it now (the viewer excluded). */
  deciders: string[];
  /** One plain sentence: why the viewer can or can't decide, and who can. */
  sentence: string;
  /** True when nobody at all can decide it yet: a second admin is needed. */
  nobody: boolean;
}

const same = (a: string | null | undefined, b: string | null | undefined) => Boolean(a && b && a.trim().toLowerCase() === b.trim().toLowerCase());

/** A short headline for a request: its summary's first clause ("Publish desktop-v0.1.39 to customers"). */
export function requestHeadline(summary: string, fallback: string): string {
  const first = summary.split(/:\s|\.\s/)[0]?.trim() ?? "";
  const tidy = first.replace(/\b([A-Za-z]+) \1-/g, "$1-");
  if (!tidy) return fallback;
  return tidy.length > 96 ? `${tidy.slice(0, 95).trimEnd()}…` : tidy;
}

export function personLabel(p: { name: string | null; email: string | null }): string {
  return p.name?.trim() || p.email?.trim() || "a teammate";
}

export function nameList(names: ReadonlyArray<string>): string {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} or ${names[1]}`;
  if (names.length === 3) return `${names[0]}, ${names[1]} or ${names[2]}`;
  return `${names.slice(0, 2).join(", ")} or ${names.length - 2} others`;
}

/** Owners/admins who may decide (by the server's rules), the key's creator excluded while someone else exists. */
export function eligibleDeciders(facts: DeciderFacts): DeciderFacts["admins"][number][] {
  const inGroup = (id: string) => !facts.approverGroup || facts.approverGroup.includes(id);
  const all = facts.admins.filter((a) => inGroup(a.userId) && a.userId !== facts.firstApproverUserId);
  const notCreator = all.filter((a) => !same(a.email, facts.keyCreatedBy));
  return notCreator;
}

export function whoCanDecide(facts: DeciderFacts, viewer: Viewer): WhoCanDecide {
  const others = eligibleDeciders(facts).filter((a) => a.userId !== viewer.userId);
  const names = others.map(personLabel);
  const nobody = names.length === 0;
  const who = nameList(names);
  const decides = names.length === 1 ? `${who} decides.` : `${who} can decide.`;
  const isAdmin = viewer.roles.includes("owner") || viewer.roles.includes("admin");
  const result = (block: DecideBlock | null, sentence: string, canDecide = false): WhoCanDecide => ({ canDecide, block, deciders: names, nobody, sentence });
  if (!isAdmin) return result("needs_admin_role", `Needs an owner or admin; you're ${viewer.roles[0] === "admin" ? "an admin" : `a ${viewer.roles[0] ?? "member"}`} here. ${nobody ? "An owner can change roles in Members." : decides}`);
  if (facts.approverGroup && !facts.approverGroup.includes(viewer.userId)) return result("not_in_approver_group", `Needs this environment's approver group, and you're not in it. ${nobody ? "Add someone in Governance." : decides}`);
  if (facts.firstApproverUserId === viewer.userId) return result("already_approved_by_you", nobody ? "You gave the first approval. Make a teammate an admin in Members to give the second." : `You gave the first approval. ${who} can give the second.`);
  if (same(viewer.email, facts.keyCreatedBy)) {
    // The server lets the only owner/admin decide their own key's requests after a quiet day; it's recorded.
    if (facts.admins.length === 1) return { canDecide: true, block: null, deciders: [], nobody: true, sentence: "You're the only admin, so you can decide your own agent's request. It's recorded that way." };
    return result("you_created_key", nobody ? "You created this agent's key, and nobody else can decide yet. Make a teammate an admin in Members." : `You created this agent's key, so ${decides}`);
  }
  return result(null, facts.firstApproverUserId ? "One approval is in. You can give the second." : "You can decide this.", true);
}

/**
 * Pending requests that a newer request from the same agent key replaces: same action, environment
 * and target, still pending, older. Returns their ids with the newer request's id.
 */
export function supersededRequests<R extends { id: string; apiKeyId: string; actionKind: string; environment: string; target: string; status: string; createdAt: Date }>(rows: ReadonlyArray<R>): { id: string; by: string }[] {
  const newest = new Map<string, R>();
  for (const r of rows) {
    if (r.status !== "pending") continue;
    const k = `${r.apiKeyId}\u0000${r.actionKind}\u0000${r.environment}\u0000${r.target}`;
    const cur = newest.get(k);
    if (!cur || r.createdAt.getTime() > cur.createdAt.getTime()) newest.set(k, r);
  }
  const out: { id: string; by: string }[] = [];
  for (const r of rows) {
    if (r.status !== "pending") continue;
    const k = `${r.apiKeyId}\u0000${r.actionKind}\u0000${r.environment}\u0000${r.target}`;
    const n = newest.get(k)!;
    if (n.id !== r.id) out.push({ id: r.id, by: n.id });
  }
  return out;
}
