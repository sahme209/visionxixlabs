import { expect, it } from "vitest";
import { pendingAdminInvites, pendingInvites } from "../pendingInvites";

const now = new Date("2026-11-30T12:00:00Z");
const row = (daysAgo: number, email: string, role: string) => ({ occurredAt: new Date(now.getTime() - daysAgo * 86_400_000), detail: { action: "team_invite_minted", email, role } });

it("lists unexpired invites for people who have not joined, newest per email", () => {
  const list = pendingInvites([
    row(1, "a@example.com", "admin"), row(3, "A@example.com", "operator"),
    row(2, "joined@example.com", "admin"), row(8, "old@example.com", "admin"),
    { occurredAt: now, detail: { email: 5 } },
  ], ["Joined@example.com"], now);
  expect(list.map((i) => [i.email, i.role])).toEqual([["a@example.com", "admin"]]);
  expect(list[0].expiresAt.toISOString()).toBe("2026-12-06T12:00:00.000Z");
  expect(pendingAdminInvites(list)).toBe(1);
});

it("drops invites sent before that person was removed", () => {
  const removedAt = new Date(now.getTime() - 86_400_000);
  expect(pendingInvites([row(2, "gone@example.com", "operator")], [], now, new Map([["gone@example.com", removedAt]]))).toEqual([]);
  expect(pendingInvites([row(0, "gone@example.com", "operator")], [], now, new Map([["gone@example.com", removedAt]]))).toHaveLength(1);
});

it("an invite cancelled by email is void, so its link is refused", async () => {
  const { inviteRevokedBy } = await import("@/lib/workforce/domains/inviteLinks");
  const payload = { organizationId: "o", email: "Pat@Example.com", role: "operator", invitedByUserId: "a", expiresAt: Date.now() + 86_400_000, issuedAt: Date.now() - 1000, nonce: "n1" } as Parameters<typeof inviteRevokedBy>[0];
  expect(inviteRevokedBy(payload, [{ kind: "invite.revoked", subjectId: "pat@example.com", createdAt: new Date() }])).toBe("invite_revoked");
  expect(inviteRevokedBy(payload, [{ kind: "invite.revoked", subjectId: "other@example.com", createdAt: new Date() }])).toBeNull();
});

it("says how long ago an invite went out and when its link runs out", async () => {
  const { inviteSentLabel, inviteExpiryLabel } = await import("../pendingInvites");
  const at = (ms: number) => new Date(now.getTime() + ms);
  expect(inviteSentLabel(at(-10 * 60_000), now)).toBe("sent just now");
  expect(inviteSentLabel(at(-3 * 3_600_000), now)).toBe("sent 3 hours ago");
  expect(inviteSentLabel(at(-1 * 3_600_000), now)).toBe("sent 1 hour ago");
  expect(inviteSentLabel(at(-30 * 3_600_000), now)).toBe("sent yesterday");
  expect(inviteSentLabel(at(-4 * 86_400_000), now)).toBe("sent 4 days ago");
  // A just-sent invite reads as the full week, not "6 days".
  expect(inviteExpiryLabel(at(7 * 86_400_000 - 60_000), now)).toEqual({ text: "expires in 7 days", soon: false });
  expect(inviteExpiryLabel(at(30 * 3_600_000), now)).toEqual({ text: "expires in 1 day", soon: false });
  expect(inviteExpiryLabel(at(5 * 3_600_000), now)).toEqual({ text: "expires in 5 hours", soon: true });
  expect(inviteExpiryLabel(at(20 * 60_000), now)).toEqual({ text: "expires within the hour", soon: true });
  expect(inviteExpiryLabel(at(-1), now)).toEqual({ text: "expired", soon: true });
});

it("reads the invite flash, including the earlier bare-URL format, and drops anything malformed", async () => {
  const { encodeInviteFlash, parseInviteFlash } = await import("../pendingInvites");
  const url = "https://app.test/accept-invite/tok";
  expect(parseInviteFlash(encodeInviteFlash({ url, email: "pat@example.test", resent: true }))).toEqual({ url, email: "pat@example.test", resent: true });
  expect(parseInviteFlash(url)).toEqual({ url, email: null, resent: false });
  expect(parseInviteFlash(JSON.stringify({ url, email: "not an email", resent: "yes" }))).toEqual({ url, email: null, resent: false });
  expect(parseInviteFlash("{broken")).toBeNull();
  expect(parseInviteFlash(JSON.stringify({ email: "pat@example.test" }))).toBeNull();
  expect(parseInviteFlash(undefined)).toBeNull();
});
