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
