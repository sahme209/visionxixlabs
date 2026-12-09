/**
 * Company sign-in health (pure): will the workspace's company sign-in (SSO) keep working, and does
 * "Require company sign-in" cover everyone it should. Facts are read by companySignInHealthFacts.ts;
 * drawn by components/cockpit/CompanySignInHealth.tsx in cockpit Settings → Security (owners and
 * admins). Read-only: connections are changed in the desktop app (Settings → Identity).
 */

/** A SAML signing certificate ending within this many days is called out. */
export const CERT_WARN_DAYS = 30;
/** Within this many days the line turns red. */
export const CERT_BAD_DAYS = 7;
/** A connection set up but not turned on for this long is called out. */
export const PENDING_DAYS = 7;

export interface CshProvider {
  protocol: "oidc" | "saml";
  status: "pending" | "active" | "needs_attention" | "revoked" | string;
  createdAt: Date;
  managedDomains: string[];
  verifiedDomains: string[];
  enforceSso: boolean;
  /**
   * SAML only: when each signing certificate in the saved metadata ends. null = the metadata can't be
   * read (sign-in would be refused); [] = readable but no certificate date could be read (not judged).
   * Always null for OIDC and never looked at.
   */
  certEnds: Date[] | null;
}
export interface CshFacts { providers: CshProvider[] }

export type CshKind = "needs_attention" | "metadata_unreadable" | "cert_ended" | "cert_ending" | "required_unverified" | "pending_long";
export interface CshNeed { kind: CshKind; tone: "bad" | "wait"; title: string; detail: string; href: string; action: string }
export interface CompanySignInScene { tone: "ok" | "wait" | "bad"; headline: string; sub: string; needs: CshNeed[] }

export const SSO_SECTION_HREF = "#company-sign-in-heading";
export const HEALTH_DOCS_HREF = "/docs/sso-setup#health";
export const FINISH_DOCS_HREF = "/docs/sso-setup#finish";

const DAY = 86_400_000;
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;
const day = (d: Date) => d.toISOString().slice(0, 10);
const name = (p: CshProvider) => (p.protocol === "saml" ? "SAML sign-in" : "OpenID Connect sign-in");
const list = (xs: string[]) => (xs.length <= 3 ? xs.join(", ") : `${xs.slice(0, 3).join(", ")} and ${xs.length - 3} more`);

export function companySignInHealth(f: CshFacts, now: Date): CompanySignInScene {
  const needs: CshNeed[] = [];
  const t = now.getTime();
  const live = f.providers.filter((p) => p.status !== "revoked");

  for (const p of live) {
    if (p.status === "needs_attention") {
      needs.push({ kind: "needs_attention", tone: "bad", title: `${name(p)} is off until it is tested again`, detail: `Its client secret was changed, so V19 stopped using it until a test sign-in passes with the new one.${p.enforceSso ? " While it is off, \"Require company sign-in\" doesn't apply either, so people on your domains can sign in with a password or Google." : " People sign in with their other methods meanwhile."} Run Test in browser, then Activate, in the desktop app under Settings → Identity.`, href: FINISH_DOCS_HREF, action: "How to test it" });
      continue;
    }
    if (p.status === "pending") {
      const age = t - p.createdAt.getTime();
      if (age >= PENDING_DAYS * DAY) needs.push({ kind: "pending_long", tone: "wait", title: `${name(p)} was set up ${plural(Math.floor(age / DAY), "day")} ago but never turned on`, detail: "Nobody can use it until domains are verified, a test sign-in passes and it is activated in the desktop app under Settings → Identity. Remove it there if you no longer need it.", href: FINISH_DOCS_HREF, action: "Finish setting it up" });
      continue;
    }
    if (p.status !== "active") continue;

    if (p.protocol === "saml") {
      if (p.certEnds === null) {
        needs.push({ kind: "metadata_unreadable", tone: "bad", title: "SAML sign-in can't read its saved metadata", detail: "V19 refuses every SAML sign-in while the metadata it holds is incomplete. Download the metadata from your identity provider again and paste it in the desktop app under Settings → Identity.", href: HEALTH_DOCS_HREF, action: "How to fix it" });
      } else if (p.certEnds.length) {
        const last = new Date(Math.max(...p.certEnds.map((d) => d.getTime())));
        const left = last.getTime() - t;
        if (left <= 0) {
          needs.push({ kind: "cert_ended", tone: "bad", title: `SAML signing certificate ended on ${day(last)}`, detail: "Your identity provider has most likely moved to a new certificate. V19 only trusts the certificates in the metadata it holds, so sign-ins signed with a new one are refused. Download the metadata again and paste it in the desktop app under Settings → Identity.", href: HEALTH_DOCS_HREF, action: "How to fix it" });
        } else if (left <= CERT_WARN_DAYS * DAY) {
          const days = Math.ceil(left / DAY);
          needs.push({ kind: "cert_ending", tone: days <= CERT_BAD_DAYS ? "bad" : "wait", title: `SAML signing certificate ends in ${plural(days, "day")}`, detail: `It ends on ${day(last)}. When your identity provider switches to its next certificate, sign-in is refused until V19 has it too. Once the new certificate is in your provider's metadata, paste the metadata again in the desktop app under Settings → Identity; V19 trusts every certificate listed, so the switch-over doesn't break sign-in.`, href: HEALTH_DOCS_HREF, action: "How to renew it" });
        }
      }
    }

    if (p.enforceSso) {
      const unverified = p.managedDomains.filter((d) => !p.verifiedDomains.includes(d));
      if (unverified.length) needs.push({ kind: "required_unverified", tone: "wait", title: `Company sign-in isn't required on ${list(unverified)} yet`, detail: `"Require company sign-in" only covers verified domains, so people on ${unverified.length === 1 ? "that domain" : "those domains"} can still sign in with a password or Google. Publish the TXT record and choose Verify domains in the desktop app under Settings → Identity.`, href: FINISH_DOCS_HREF, action: "Verify the domains" });
    }
  }

  const order: Record<CshKind, number> = { needs_attention: 0, metadata_unreadable: 1, cert_ended: 2, cert_ending: 3, required_unverified: 4, pending_long: 5 };
  needs.sort((a, b) => (a.tone === b.tone ? order[a.kind] - order[b.kind] : a.tone === "bad" ? -1 : 1));
  const tone: CompanySignInScene["tone"] = needs.some((n) => n.tone === "bad") ? "bad" : needs.length ? "wait" : "ok";
  const headline = needs.length ? `${plural(needs.length, "company sign-in problem")} to look at` : "Company sign-in is working as set";
  const active = live.filter((p) => p.status === "active");
  const sub = active.length
    ? `${active.map(name).join(" and ")} on${active.some((p) => p.enforceSso) ? ", required for verified domains" : ", optional"}. Owners always keep their usual sign-in.`
    : "No company sign-in is on. Owners always keep their usual sign-in.";
  return { tone, headline, sub, needs };
}
