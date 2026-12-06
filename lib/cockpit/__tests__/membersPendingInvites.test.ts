/** @vitest-environment jsdom */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
const io = vi.hoisted(() => ({ context: vi.fn(), member: vi.fn(), members: vi.fn(), users: vi.fn(), invites: vi.fn(), events: vi.fn(), cookie: vi.fn() }));
vi.mock("@/lib/auth/currentContext", () => ({ currentContext: io.context }));
vi.mock("next/navigation", () => ({ redirect: (url: string) => { throw Error(url); } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: (name: string) => io.cookie(name) }) }));
vi.mock("@/lib/db", () => ({ prisma: { orgMembership: { findUnique: io.member, findMany: io.members }, user: { findMany: io.users }, secureAuditRecord: { findMany: io.invites }, auditEvent: { findMany: io.events } } }));
import MembersPage from "@/app/control/members/page";

const HOUR = 3_600_000;
beforeEach(() => {
  vi.resetAllMocks();
  process.env.NEXTAUTH_URL = "https://app.test";
  io.context.mockResolvedValue({ isAuthenticated: true, userId: "user_1", organizationId: "org_1", email: "owner@example.test", roles: ["owner"] });
  io.member.mockResolvedValue({ role: "owner", acceptedAt: new Date() });
  io.members.mockResolvedValue([{ id: "m1", userId: "user_1", role: "owner", acceptedAt: new Date(), invitedBy: null, providerScopes: [] }]);
  io.users.mockResolvedValue([{ id: "user_1", email: "owner@example.test" }]);
  io.invites.mockResolvedValue([
    { occurredAt: new Date(Date.now() - 2 * HOUR), detail: { action: "team_invite_minted", email: "new@example.test", role: "admin" } },
    { occurredAt: new Date(Date.now() - (7 * 24 - 5) * HOUR), detail: { action: "team_invite_minted", email: "late@example.test", role: "operator" } },
  ]);
  io.events.mockResolvedValue([]);
  io.cookie.mockReturnValue(undefined);
});
afterEach(() => cleanup());

it("shows how long ago each invite went out and when its link runs out, flagging the last day", async () => {
  render(await MembersPage({}));
  const list = within(screen.getByRole("region", { name: "Pending invitations" }));
  expect(list.getByText(/Sent 2 hours ago/)).toBeTruthy();
  expect(list.getByText("link expires in 7 days")).toBeTruthy();
  const soon = list.getByText("link expires in 5 hours");
  expect(soon.className).toContain("font-medium");
  expect(soon.className).not.toContain("amber");
  expect(list.queryByText(/2026-\d\d-\d\d ·/)).toBeNull();
});

it("asks before cancelling an invite: the first click only opens the confirmation", async () => {
  render(await MembersPage({}));
  const list = within(screen.getByRole("region", { name: "Pending invitations" }));
  const summary = list.getByLabelText("Cancel invitation for new@example.test");
  expect(summary.tagName).toBe("SUMMARY");
  const details = summary.closest("details")!;
  expect(details.open).toBe(false);
  expect(within(details).getByText(/Every link sent to that address stops working/)).toBeTruthy();
  const confirm = within(details).getByRole("button", { name: "Cancel invitation" });
  expect(confirm.closest("form")?.getAttribute("action")).toBe("/api/team/invite/revoke");
  expect(list.getByRole("button", { name: "Resend invitation to new@example.test" }).closest("form")?.querySelector("input[name=resend]")?.getAttribute("value")).toBe("1");
});

it("names who a resent invitation went to and that earlier links still work", async () => {
  io.cookie.mockImplementation((name: string) => name === "v19_invite_link" ? { value: JSON.stringify({ url: "https://app.test/accept-invite/tok", email: "new@example.test", resent: true }) } : undefined);
  render(await MembersPage({ searchParams: Promise.resolve({ notice: "invite_emailed" }) }));
  const status = screen.getAllByRole("status").find((el) => el.textContent?.includes("Fresh invitation emailed"))!;
  expect(status.textContent).toContain("Fresh invitation emailed to new@example.test.");
  expect(status.textContent).toContain("Earlier links for that address keep working until they expire");
  expect(within(status).getByText("https://app.test/accept-invite/tok")).toBeTruthy();
});

it("still reads a first invite's bare-link flash without naming anyone", async () => {
  io.cookie.mockImplementation((name: string) => name === "v19_invite_link" ? { value: "https://app.test/accept-invite/tok" } : undefined);
  render(await MembersPage({ searchParams: Promise.resolve({ notice: "invite_sent" }) }));
  const status = screen.getAllByRole("status").find((el) => el.textContent?.includes("Invitation link created"))!;
  expect(status.textContent).not.toContain("Fresh");
  expect(status.textContent).not.toContain("Earlier links");
});
