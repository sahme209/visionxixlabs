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
