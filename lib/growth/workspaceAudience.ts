/**
 * Personal vs company workspaces (owner-approved 2026-12-03, "Free for personal projects").
 * Pure. A workspace is "personal" when its first owner signed up with a personal-mail address,
 * "company" when the address is on any other well-formed domain, and "unknown" when there is no
 * usable address. This only labels workspaces for the founder funnel and onboarding wording; it
 * never changes what a workspace can do or what it pays.
 */

/** Consumer mail domains. A workspace owned from one of these is treated as personal. */
export const PERSONAL_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "yahoo.com", "ymail.com",
  "icloud.com", "me.com", "mac.com", "aol.com", "proton.me", "protonmail.com", "pm.me", "gmx.com", "gmx.net",
  "mail.com", "yandex.com", "yandex.ru", "zoho.com", "fastmail.com", "hey.com", "tutanota.com", "qq.com", "163.com",
]);

export type WorkspaceAudience = "personal" | "company" | "unknown";

/** The lower-cased domain of a well-formed address, or null. */
export function mailDomain(email: string | null | undefined): string | null {
  if (!email) return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const domain = email.slice(at + 1).trim().toLowerCase();
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain) ? domain : null;
}

export const isPersonalMailDomain = (domain: string): boolean => PERSONAL_MAIL_DOMAINS.has(domain.toLowerCase());

/** Which audience a workspace belongs to, from its first owner's email. */
export function workspaceAudience(ownerEmail: string | null | undefined): WorkspaceAudience {
  const domain = mailDomain(ownerEmail);
  if (!domain) return "unknown";
  return isPersonalMailDomain(domain) ? "personal" : "company";
}
