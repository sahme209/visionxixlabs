/**
 * Allowed email domains for invitations. Pure: no I/O.
 *
 * An owner can limit who can be invited into the workspace to company email domains, so a mistyped or
 * personal address never gets a link. A listed domain also covers its subdomains (example.com allows
 * eu.example.com). An empty list allows any address, which is the default.
 */

export const MAX_EMAIL_DOMAINS = 20;

/** A hostname of at least two labels, letters/digits/hyphens, as people type it (lower-cased). */
const DOMAIN = /^(?=.{3,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,63}$/;

export type DomainListResult =
  | { ok: true; domains: string[] }
  | { ok: false; error: "domain_invalid"; entry: string }
  | { ok: false; error: "too_many_domains" };

/** Parse what an owner typed: commas, spaces or new lines; "@" and "*." prefixes are dropped; duplicates removed. */
export function parseEmailDomains(raw: unknown): DomainListResult {
  const parts = (Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/[\s,;]+/) : [])
    .map((p) => p.trim().toLowerCase().replace(/^@/, "").replace(/^\*\./, "").replace(/\.$/, ""))
    .filter(Boolean);
  const domains: string[] = [];
  for (const p of parts) {
    if (!DOMAIN.test(p)) return { ok: false, error: "domain_invalid", entry: p.slice(0, 80) };
    if (!domains.includes(p)) domains.push(p);
  }
  if (domains.length > MAX_EMAIL_DOMAINS) return { ok: false, error: "too_many_domains" };
  return { ok: true, domains };
}

export function emailDomainOf(email: string): string | null {
  const at = email.lastIndexOf("@");
  if (at < 1 || at === email.length - 1) return null;
  return email.slice(at + 1).trim().toLowerCase().replace(/\.$/, "");
}

/** Whether this address may be invited. No list means anyone. */
export function emailAllowed(email: string, domains: readonly string[]): boolean {
  if (domains.length === 0) return true;
  const d = emailDomainOf(email);
  if (!d) return false;
  return domains.some((allowed) => d === allowed || d.endsWith(`.${allowed}`));
}

/** Existing members whose email isn't on the list: nothing happens to them, but an owner should know. */
export function membersOutside<T extends { email: string | null }>(members: readonly T[], domains: readonly string[]): T[] {
  if (domains.length === 0) return [];
  return members.filter((m) => !m.email || !emailAllowed(m.email, domains));
}

/** One line for the audit log: what the list became and what it replaced. */
export function domainChangeSummary(before: readonly string[], after: readonly string[]): string {
  const show = (l: readonly string[]) => (l.length ? l.join(", ") : "any domain");
  return `Allowed email domains for invitations changed from ${show(before)} to ${show(after)}`;
}
