import { z } from "zod";

// Unsigned navigation hints only. No issuer, login, membership or execution grant.
const opaque = z.string().min(1).max(200).regex(/^[A-Za-z0-9_-]+$/);
const instant = z.string().max(32).refine(value => { try { return new Date(value).toISOString() === value; } catch { return false; } });
const schema = z.object({ destination: z.literal("members"), expectedUserId: opaque, organizationId: opaque,
 membershipAcceptedAt: instant, membershipUpdatedAt: instant, issuedAt: instant, expiresAt: instant,
 // Optional: open the invite with the Approver role template selected (lib/members/roleTemplates.ts). Grants nothing.
 template: z.literal("approver").optional() }).strict();
export type BrowserNavigationIntent = Readonly<z.infer<typeof schema>>;
export const BROWSER_NAVIGATION_FIELDS = ["destination", "expectedUserId", "organizationId", "membershipAcceptedAt", "membershipUpdatedAt", "issuedAt", "expiresAt"] as const;
/** Optional fields: a hint may carry them, but their absence never makes a request look like navigation. */
export const BROWSER_NAVIGATION_OPTIONAL_FIELDS = ["template"] as const;
export function parseBrowserNavigationIntent(input: unknown, now: number): BrowserNavigationIntent | null {
 // A form or query with no template sends null or ""; treat that as absent.
 const cleaned = input && typeof input === "object" && !Array.isArray(input)
  ? Object.fromEntries(Object.entries(input as Record<string, unknown>).filter(([key, value]) => !((BROWSER_NAVIGATION_OPTIONAL_FIELDS as readonly string[]).includes(key) && (value === null || value === undefined || value === ""))))
  : input;
 const parsed = schema.safeParse(cleaned);
 if (!parsed.success || !Number.isSafeInteger(now) || now < 0) return null;
 const hint = parsed.data, issued = Date.parse(hint.issuedAt), expiry = Date.parse(hint.expiresAt);
 if (issued > now || expiry <= now || expiry <= issued || expiry - issued > 300_000) return null;
 return Object.freeze(hint);
}
export function browserNavigationIntentPath(hint: BrowserNavigationIntent): string {
 // Reparse even typed input; callers may receive untrusted runtime values.
 const parsed = schema.parse(hint);
 return `/workspace-handoff?${new URLSearchParams(parsed).toString()}`;
}
export function matchesBrowserNavigationMembership(hint: BrowserNavigationIntent, membership: { acceptedAt: Date | null; updatedAt?: Date } | null): boolean {
 try { return membership?.acceptedAt?.toISOString() === hint.membershipAcceptedAt && membership.updatedAt?.toISOString() === hint.membershipUpdatedAt; } catch { return false; }
}

export function browserNavigationMembersPath(hint: BrowserNavigationIntent): string {
 const parsed = schema.parse(hint);
 return `/control/members?${new URLSearchParams({ desktopNavigation: "1", ...parsed }).toString()}`;
}
export function parseBrowserNavigationArrival(input: Record<string, unknown>, now: number): BrowserNavigationIntent | null {
 const { desktopNavigation, ...rest } = input;
 return desktopNavigation === "1" ? parseBrowserNavigationIntent(rest, now) : null;
}
