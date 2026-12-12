/**
 * Two-step coverage: who in this workspace can still get in with only a password, and what requiring
 * two-step sign-in (Settings → Security → Session length, "Require two-step sign-in for password
 * sign-ins") would do to them right now. Pure: no I/O. Drawn by components/cockpit/TwoStepCoverage.tsx
 * and checked again by the session policy route before it turns the requirement on.
 *
 * The requirement ends a browser session that signed in with a password and no second step
 * (lib/auth/sessionPolicy.ts, `passwordOnly`). Google, GitHub, GitLab, Cognito and company sign-in
 * sessions aren't affected, and an account with no password can't sign in with one. It applies to
 * owners too, so they are counted like everyone else.
 *
 * Password sign-ins come from the `auth.signin` audit record (provider `credentials`) of the last 30
 * days. An account with two-step on always gives its code when signing in with its password, so only
 * accounts with a password and two-step off can be stopped. When the records can't be read the scene
 * says it can't tell who would be stopped, never "nobody".
 */
import { SIGN_IN_WINDOW_DAYS, type CsSignIns } from "@/lib/iam/companySignIn";

export interface TsMember {
  id: string;
  email: string;
  role: string;
  /** The account has a password (it can sign in with one). */
  hasPassword: boolean;
  /** The account has two-step sign-in turned on. */
  twoStepOn: boolean;
}

export interface TwoStepInput {
  /** The workspace already requires two-step sign-in for password sign-ins. */
  required: boolean;
  /** Accepted members only. */
  members: TsMember[];
  /** By lower-cased email. null = the sign-in records couldn't be read. */
  signIns: Map<string, CsSignIns> | null;
}

export type TsKind = "password_only" | "password_unused";

export interface TsFinding {
  kind: TsKind;
  tone: "bad" | "wait";
  memberId: string;
  email: string;
  title: string;
  detail: string;
}

export interface TwoStepScene {
  tone: "ok" | "wait" | "bad";
  headline: string;
  sub: string;
  findings: TsFinding[];
  /** Two-step on, or no password at all. */
  guarded: number;
  total: number;
  /** Password accounts with two-step off who signed in with only a password in the window.
   *  null = sign-ins couldn't be read, so nobody can say. */
  wouldBeStopped: { memberId: string; email: string; signIns: number }[] | null;
}

const norm = (e: string) => e.trim().toLowerCase();
const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
const times = (n: number) => (n === 1 ? "once" : `${n} times`);

export function twoStepCoverage(input: TwoStepInput): TwoStepScene {
  const findings: TsFinding[] = [];
  const stopped: { memberId: string; email: string; signIns: number }[] = [];
  let guarded = 0;
  let unused = 0;
  for (const m of input.members) {
    if (m.twoStepOn || !m.hasPassword) { guarded++; continue; }
    const passwordSignIns = input.signIns?.get(norm(m.email))?.other.credentials ?? 0;
    if (input.signIns !== null && passwordSignIns > 0) {
      stopped.push({ memberId: m.id, email: m.email, signIns: passwordSignIns });
      findings.push({
        kind: "password_only", tone: "bad", memberId: m.id, email: m.email,
        title: input.required
          ? `${m.email} is asked to sign in again after each password sign-in`
          : `${m.email} signs in with only a password`,
        detail: input.required
          ? `They signed in with a password ${times(passwordSignIns)} in the last ${SIGN_IN_WINDOW_DAYS} days, without a second step, so this workspace doesn't open for them. They turn on two-step sign-in under Settings → Security, then sign in again.`
          : `They did ${times(passwordSignIns)} in the last ${SIGN_IN_WINDOW_DAYS} days. Once you require two-step sign-in, that stops opening this workspace. Ask them to turn it on under Settings → Security first.`,
      });
      continue;
    }
    // Requiring two-step already refuses a password-only sign-in, so an unused password isn't a way in.
    if (input.required) continue;
    unused++;
    if (input.signIns === null) continue;
    findings.push({
      kind: "password_unused", tone: "wait", memberId: m.id, email: m.email,
      title: `${m.email} can still open this workspace with only a password`,
      detail: `They have a password and two-step sign-in is off. They didn't sign in with it in the last ${SIGN_IN_WINDOW_DAYS} days, so requiring two-step wouldn't stop them today, but anyone with that password could get in.`,
    });
  }

  const total = input.members.length;
  const wouldBeStopped = input.signIns === null ? null : stopped;
  let tone: TwoStepScene["tone"];
  let headline: string;
  let sub: string;
  if (input.required) {
    if (input.signIns === null) {
      tone = "wait";
      headline = "Two-step sign-in is required, but V19 can't read recent sign-ins";
      sub = "Every password sign-in without a second step is refused. V19 couldn't read the sign-in records, so it can't say whether anyone is being turned away.";
    } else if (stopped.length) {
      tone = "wait";
      headline = `${people(stopped.length)} signing in with only a password ${stopped.length === 1 ? "is" : "are"} being turned away`;
      sub = "Two-step sign-in is required, so their password sign-ins don't open this workspace. Each of them turns it on for their own account.";
    } else {
      tone = "ok";
      headline = "Two-step sign-in guards every password in this workspace";
      sub = `Required for password sign-ins. ${guarded} of ${people(total)} have two-step on or no password, and nobody was turned away in the last ${SIGN_IN_WINDOW_DAYS} days.`;
    }
  } else if (input.signIns === null) {
    tone = "wait";
    headline = "V19 can't tell who would be stopped";
    sub = `${unused === 0 ? "Nobody" : people(unused)} can open this workspace with only a password. V19 couldn't read recent sign-ins, so it can't say who uses one; requiring two-step sign-in asks you to confirm first.`;
  } else if (stopped.length) {
    tone = "bad";
    headline = `Requiring two-step sign-in would stop ${people(stopped.length)} today`;
    sub = `They signed in with only a password in the last ${SIGN_IN_WINDOW_DAYS} days. Ask them to turn on two-step sign-in, then require it below.`;
  } else if (unused) {
    tone = "wait";
    headline = `Nobody would be stopped, but ${people(unused)} can get in with only a password`;
    sub = "Requiring two-step sign-in below closes that without stopping anyone who signed in recently.";
  } else {
    tone = "ok";
    headline = "Everyone is ready for two-step sign-in";
    sub = "Every member has two-step on or no password, so requiring it wouldn't stop anyone.";
  }

  const order: Record<TsKind, number> = { password_only: 0, password_unused: 1 };
  findings.sort((a, b) => order[a.kind] - order[b.kind] || a.email.localeCompare(b.email));
  return { tone, headline, sub, findings, guarded, total, wouldBeStopped };
}
