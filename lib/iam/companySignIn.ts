/**
 * Company sign-in coverage: who on the member list your identity provider actually guards, and what
 * would happen if you required company sign-in now. Pure: no I/O, no clock beyond `now`. Drawn by
 * components/cockpit/CompanySignInCoverage.tsx on Members → People, used by the desktop's
 * "Require company sign-in" step and checked again by the enforcement route before it turns it on.
 *
 * Company sign-in guards someone only when their email is on a verified domain of an active
 * identity provider AND that provider requires it (lib/identity/ssoEnforcement.ts). Owners are always
 * exempt, so a broken provider can't lock the company out. Everyone else can sign in with a password,
 * Google, GitHub, GitLab or Cognito, so turning them off in the identity provider doesn't stop them.
 *
 * Sign-ins come from the `auth.signin` audit record each successful sign-in writes. Only the last 30
 * days are read. Someone with no sign-in in that window is "not seen", never counted as ready. When
 * the records can't be read the scene says it can't tell who would be stopped, never "nobody".
 */
import { COMPANY_SIGN_IN_PROVIDER, emailDomain } from "@/lib/identity/ssoEnforcement";

export const SIGN_IN_WINDOW_DAYS = 30;

export interface CsProvider { verifiedDomains: string[]; enforceSso: boolean }
export interface CsMember { id: string; email: string; role: string; self?: boolean }
export interface CsSignIns {
  /** Company sign-ins in the window. */
  company: number;
  /** Other sign-ins in the window, by NextAuth provider id. */
  other: Record<string, number>;
  lastOtherAt: string | null;
}

export interface CompanySignInInput {
  /** Active, not revoked providers only. */
  providers: CsProvider[];
  /** Accepted members only. */
  members: CsMember[];
  /** By lower-cased email. null = the sign-in records couldn't be read. */
  signIns: Map<string, CsSignIns> | null;
}

export type CsKind = "would_be_stopped" | "outside_domains" | "not_seen";

export interface CsFinding {
  kind: CsKind;
  tone: "bad" | "wait";
  memberId: string;
  email: string;
  title: string;
  detail: string;
}

export interface CompanySignInScene {
  /** false: no active provider with a verified domain, so nothing is shown. */
  inUse: boolean;
  /** Every provider with verified domains requires company sign-in. */
  required: boolean;
  headline: string;
  sub: string;
  findings: CsFinding[];
  /** Guarded now (enforced) or would be guarded once required: on a verified domain, not an owner. */
  covered: number;
  /** Members on a domain whose provider doesn't require it yet who signed in another way in the window.
   *  null = sign-ins couldn't be read, so nobody can say. */
  wouldBeStopped: { memberId: string; email: string; methods: string[] }[] | null;
}

const METHOD: Record<string, string> = {
  credentials: "a password", google: "Google", github: "GitHub", gitlab: "GitLab", cognito: "Cognito",
};
export const methodLabel = (id: string) => METHOD[id] ?? "another sign-in";

const norm = (e: string) => e.trim().toLowerCase();

function list(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

export function companySignIn(input: CompanySignInInput): CompanySignInScene {
  const providers = input.providers.filter((p) => p.verifiedDomains.length > 0);
  const empty: CompanySignInScene = { inUse: false, required: false, headline: "", sub: "", findings: [], covered: 0, wouldBeStopped: [] };
  if (providers.length === 0) return empty;

  // A domain is enforced when any provider listing it requires company sign-in, as companySignInRequired reads it.
  const enforced = new Set<string>();
  const verified = new Set<string>();
  for (const p of providers) for (const d of p.verifiedDomains.map((x) => x.toLowerCase())) {
    verified.add(d);
    if (p.enforceSso) enforced.add(d);
  }
  const required = [...verified].every((d) => enforced.has(d));

  const findings: CsFinding[] = [];
  const wouldBeStopped: { memberId: string; email: string; methods: string[] }[] = [];
  let covered = 0;
  let guarded = 0;
  let owners = 0;
  for (const m of input.members) {
    const domain = emailDomain(m.email);
    if (m.role === "owner") { owners++; continue; }
    if (!domain || !verified.has(domain)) {
      findings.push({
        kind: "outside_domains", tone: "wait", memberId: m.id, email: m.email,
        title: `${m.email} isn't on your company's domains`,
        detail: "They sign in with a password or a personal account, so turning them off in your identity provider doesn't stop them. Give them a company email, or remove them here when they leave.",
      });
      continue;
    }
    covered++;
    if (enforced.has(domain)) { guarded++; continue; }
    if (input.signIns === null) continue;
    const s = input.signIns.get(norm(m.email));
    const other = s ? Object.entries(s.other).filter(([, n]) => n > 0).map(([k]) => k) : [];
    if (other.length > 0) {
      const methods = [...new Set(other.map(methodLabel))];
      wouldBeStopped.push({ memberId: m.id, email: m.email, methods });
      const when = s?.lastOtherAt ? `, last on ${s.lastOtherAt.slice(0, 10)}` : "";
      findings.push({
        kind: "would_be_stopped", tone: "bad", memberId: m.id, email: m.email,
        title: `${m.email} signs in with ${list(methods)}`,
        detail: `They did in the last ${SIGN_IN_WINDOW_DAYS} days${when}. Once you require company sign-in, that stops working and they sign in through your identity provider instead. Make sure they have an account there first.`,
      });
    } else if (!s || s.company === 0) {
      findings.push({
        kind: "not_seen", tone: "wait", memberId: m.id, email: m.email,
        title: `${m.email} hasn't signed in for ${SIGN_IN_WINDOW_DAYS} days`,
        detail: "V19 can't tell yet whether they use company sign-in. Ask them to sign in through it once before you require it.",
      });
    }
  }

  const order: Record<CsKind, number> = { would_be_stopped: 0, outside_domains: 1, not_seen: 2 };
  findings.sort((a, b) => order[a.kind] - order[b.kind] || a.email.localeCompare(b.email));

  const people = input.members.length;
  const outside = findings.filter((f) => f.kind === "outside_domains").length;
  const ownerNote = owners ? `${owners} ${owners === 1 ? "owner keeps" : "owners keep"} their usual sign-in so a broken identity provider can't lock you out` : null;
  const outsideNote = outside ? `${outside} outside your domains can't be turned off from your identity provider` : null;

  let headline: string;
  let sub: string;
  if (required) {
    headline = `Company sign-in guards ${guarded} of ${people} ${people === 1 ? "person" : "people"}`;
    sub = [outsideNote, ownerNote].filter(Boolean).join(" · ") || "Turning someone off in your identity provider stops them signing in here.";
  } else if (input.signIns === null) {
    headline = `Company sign-in isn't required yet; ${covered} of ${people} ${people === 1 ? "person is" : "people are"} on your domains`;
    sub = "V19 couldn't read recent sign-ins, so it can't say who would be stopped if you required it.";
  } else if (covered > 0 && wouldBeStopped.length === 0 && !findings.some((f) => f.kind === "not_seen")) {
    headline = "Everyone on your domains already uses company sign-in";
    sub = `Requiring it now wouldn't stop anyone who signed in during the last ${SIGN_IN_WINDOW_DAYS} days. Turn it on in the desktop app under Settings → Identity.`;
  } else if (wouldBeStopped.length > 0) {
    headline = `Requiring company sign-in now would stop ${wouldBeStopped.length} ${wouldBeStopped.length === 1 ? "person" : "people"}`;
    sub = `They signed in another way in the last ${SIGN_IN_WINDOW_DAYS} days. Until it's required, turning someone off in your identity provider doesn't stop them.`;
  } else {
    headline = `Company sign-in isn't required yet; ${covered} of ${people} ${people === 1 ? "person is" : "people are"} on your domains`;
    sub = "Until it's required, turning someone off in your identity provider doesn't stop them signing in here.";
  }
  return { inUse: true, required, headline, sub, findings, covered, wouldBeStopped: input.signIns === null ? null : wouldBeStopped };
}

/** Folds `auth.signin` audit rows (entityRef `user:<email>`, detail.provider) into per-email counts. */
export function foldSignIns(rows: { entityRef: string | null; detail: unknown; createdAt: Date }[]): Map<string, CsSignIns> {
  const out = new Map<string, CsSignIns>();
  for (const r of rows) {
    if (!r.entityRef?.startsWith("user:")) continue;
    const email = norm(r.entityRef.slice(5));
    const provider = (r.detail as { provider?: unknown } | null)?.provider;
    const id = typeof provider === "string" ? provider : "unknown";
    const s = out.get(email) ?? { company: 0, other: {}, lastOtherAt: null };
    if (id === COMPANY_SIGN_IN_PROVIDER) s.company++;
    else {
      s.other[id] = (s.other[id] ?? 0) + 1;
      const at = r.createdAt.toISOString();
      if (!s.lastOtherAt || at > s.lastOtherAt) s.lastOtherAt = at;
    }
    out.set(email, s);
  }
  return out;
}
