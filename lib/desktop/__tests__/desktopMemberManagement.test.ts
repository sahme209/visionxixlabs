/** @vitest-environment jsdom */
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), remove: vi.fn(), cancel: vi.fn(), resend: vi.fn(), signOut: vi.fn(), assign: vi.fn(), exportLog: vi.fn(), readingOverview: false, context: {} as object }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("../../../desktop/src/lib/preferences", () => ({ readDesktopPreferences: vi.fn().mockResolvedValue(null), writeDesktopPreferences: vi.fn() }));
vi.mock("../../../desktop/src/lib/desktopClient", () => ({ desktopClient: {
  get config() { return m.context; }, getWorkspaceHealth: () => Promise.resolve({ ok: false, error: "not_in_this_test" }), getContextRevision: () => 1, subscribeContext: () => () => {},
  listWorkspaceMembers: () => m.readingOverview ? Promise.resolve({ ok: true, data: { currentUserId: "owner", members: [] } }) : m.list(),
  updateWorkspaceMemberRole: m.update, removeWorkspaceMember: m.remove, signOutWorkspaceMember: m.signOut, cancelWorkspaceInvite: m.cancel, resendWorkspaceInvite: m.resend, assignWorkspaceCustomRole: m.assign, exportAuditLog: m.exportLog, verifyAuditIntegrity: vi.fn(async () => ({ ok: false, error: "fixture_unavailable" })), listAuditStreams: vi.fn(async () => ({ ok: false, error: "fixture_unavailable" })), releaseEvidencePack: vi.fn(),
} }));
import { SettingsView } from "../../../desktop/src/views/SettingsView";

const identity = { kind: "desktop_session", organizationId: "test-org", userId: "owner", role: "owner", capabilities: ["members:manage"], access: { allowed: true, code: "active", title: "Active", message: "Active", planTier: "free", billingStatus: "active", pricingPath: "/plans", accessRequestPath: "/contact" } } as const;
const membersRead = (over: Record<string, unknown> = {}) => ({ ok: true, data: {
  currentUserId: "owner", currentRole: "owner", capabilities: ["members:manage"],
  members: [
    { userId: "owner", email: "owner@example.test", displayName: "Owner", role: "owner", acceptedAt: "2026-10-20T12:00:00.000Z", updatedAt: "2026-10-21T12:00:00.000Z" },
    { userId: "op", email: "op@example.test", displayName: "Op", role: "operator", acceptedAt: "2026-10-20T12:00:00.000Z", updatedAt: "2026-10-21T12:00:00.000Z", customRoleId: null },
    { userId: "adm", email: "adm@example.test", displayName: "Adm", role: "admin", acceptedAt: "2026-10-20T12:00:00.000Z", updatedAt: "2026-10-21T12:00:00.000Z", customRoleId: null },
  ],
  customRoles: [{ id: "cr1", name: "Deployer without bypass", description: "" }],
  pendingInvites: [{ email: "new@example.test", role: "operator", sentAt: "2026-12-01T00:00:00.000Z", expiresAt: "2026-12-08T00:00:00.000Z" }],
  ...over,
} });
const show = (who: object = identity) => {
  m.readingOverview = true;
  render(createElement(SettingsView, { identity: who as never }));
  m.readingOverview = false;
  fireEvent.click(screen.getByRole("tab", { name: "Team & security" }));
  fireEvent.click(screen.getByRole("tab", { name: "Permissions" }));
};
beforeEach(() => { localStorage.clear(); vi.clearAllMocks(); m.list.mockResolvedValue(membersRead()); });
afterEach(cleanup);

it("offers Remove from workspace only for other non-owner members and removes after confirming", async () => {
  m.remove.mockResolvedValue({ ok: true, data: { userId: "op", removed: true, auditRecorded: true, keysRevoked: 1 } });
  show();
  await screen.findByRole("button", { name: "Remove op@example.test from workspace" });
  expect(screen.queryByRole("button", { name: "Remove owner@example.test from workspace" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Remove op@example.test from workspace" }));
  expect(m.remove).not.toHaveBeenCalled();
  expect(screen.getByRole("alertdialog", { name: "Confirm removal" }).textContent).toMatch(/lose access immediately/);
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  await waitFor(() => expect(m.remove).toHaveBeenCalledWith("op"));
  expect(await screen.findByText(/Removed Op from the workspace\. 1 API key they made was revoked\./)).toBeTruthy();
});

it("shows the service refusal when removal is refused", async () => {
  m.remove.mockResolvedValue({ ok: false, error: "owner_cannot_be_removed" });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Remove adm@example.test from workspace" }));
  fireEvent.click(screen.getByRole("button", { name: "Remove" }));
  expect(await screen.findByText(/Owners can't be removed here/)).toBeTruthy();
});

it("hides member management controls without members:manage", async () => {
  m.list.mockResolvedValue(membersRead({ currentRole: "read_only", capabilities: ["workspace:read"], pendingInvites: [] }));
  show();
  await screen.findByText("Your role: Read only");
  expect(screen.queryByRole("button", { name: /from workspace$/ })).toBeNull();
  expect(screen.queryByText("Pending invitations")).toBeNull();
});

it("lists pending invitations and cancels one after confirming", async () => {
  m.cancel.mockResolvedValue({ ok: true, data: { email: "new@example.test", cancelled: true } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel invitation for new@example.test" }));
  expect(m.cancel).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel invitation" }));
  await waitFor(() => expect(m.cancel).toHaveBeenCalledWith("new@example.test"));
  const note = await screen.findByText(/Cancelled the invitation for new@example\.test/);
  expect(note.closest("section")?.querySelector(".settings-group-label")?.textContent).toBe("Pending invitations");
});

it("resends a pending invitation and confirms the email went out", async () => {
  m.resend.mockResolvedValue({ ok: true, data: { email: "new@example.test", role: "operator", emailed: true, expiresAt: "2026-12-12T00:00:00.000Z" } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Resend invitation to new@example.test" }));
  await waitFor(() => expect(m.resend).toHaveBeenCalledWith("new@example.test"));
  const note = await screen.findByText(/Sent new@example\.test a fresh invitation link/);
  // The confirmation sits with the invitation the person just acted on, not up in Workspace members.
  expect(note.closest("section")?.querySelector(".settings-group-label")?.textContent).toBe("Pending invitations");
  expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
});

it("offers the fresh link to copy when email isn't set up", async () => {
  m.resend.mockResolvedValue({ ok: true, data: { email: "new@example.test", role: "operator", emailed: false, expiresAt: "2026-12-12T00:00:00.000Z", inviteUrl: "https://app.test/accept-invite/tok" } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Resend invitation to new@example.test" }));
  expect(await screen.findByText(/email isn't set up for this workspace/)).toBeTruthy();
  expect(screen.getByText("https://app.test/accept-invite/tok")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Copy link" })).toBeTruthy();
});

it("shows the refusal when a resend is refused", async () => {
  m.resend.mockResolvedValue({ ok: false, error: "invite_not_pending" });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Resend invitation to new@example.test" }));
  await waitFor(() => expect(m.resend).toHaveBeenCalled());
  expect(await screen.findByText(/no longer pending/)).toBeTruthy();
  expect(screen.queryByText(/fresh invitation link/)).toBeNull();
});

it("shows Resending… on the row while it runs and how long the link has left", async () => {
  let finish: (v: unknown) => void = () => {};
  m.resend.mockReturnValue(new Promise((r) => { finish = r; }));
  m.list.mockResolvedValue(membersRead({ pendingInvites: [{ email: "new@example.test", role: "operator", sentAt: new Date(Date.now() - 3 * 3_600_000).toISOString(), expiresAt: new Date(Date.now() + 5 * 3_600_000).toISOString() }] }));
  show();
  expect(await screen.findByText(/sent 3 hours ago · link expires in 5 hours\. Resend to give them another 7 days\./)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Resend invitation to new@example.test" }));
  expect(await screen.findByText("Resending…")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Cancel invitation for new@example.test" })).toBeNull();
  finish({ ok: true, data: { email: "new@example.test", role: "operator", emailed: true, expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() } });
  expect(await screen.findByText(/Earlier links keep working until they expire/)).toBeTruthy();
});

it("drops a copied link once that invitation is cancelled", async () => {
  m.resend.mockResolvedValue({ ok: true, data: { email: "new@example.test", role: "operator", emailed: false, expiresAt: "2026-12-12T00:00:00.000Z", inviteUrl: "https://app.test/accept-invite/tok" } });
  m.cancel.mockResolvedValue({ ok: true, data: { email: "new@example.test", cancelled: true } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Resend invitation to new@example.test" }));
  expect(await screen.findByText("https://app.test/accept-invite/tok")).toBeTruthy();
  fireEvent.click(await screen.findByRole("button", { name: "Cancel invitation for new@example.test" }));
  expect(screen.getByText("Every link to this address stops working.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel invitation" }));
  expect(await screen.findByText(/Every link sent to that address stops working/)).toBeTruthy();
  expect(screen.queryByText("https://app.test/accept-invite/tok")).toBeNull();
});

it("lists custom roles in the role picker and assigns one through the custom-role API", async () => {
  m.assign.mockResolvedValue({ ok: true, data: { userId: "op", customRoleId: "cr1" } });
  show();
  const picker = await screen.findByRole("combobox", { name: "Role for op@example.test" }) as HTMLSelectElement;
  const option = [...picker.options].find((o) => o.value === "custom:cr1")!;
  expect(option.textContent).toBe("Deployer without bypass");
  // Admins keep their full role: the custom role is listed but can't be picked for them.
  const adminOption = [...(screen.getByRole("combobox", { name: "Role for adm@example.test" }) as HTMLSelectElement).options].find((o) => o.value === "custom:cr1")!;
  expect(adminOption.disabled).toBe(true);
  fireEvent.change(picker, { target: { value: "custom:cr1" } });
  fireEvent.click(screen.getByRole("button", { name: "Change role" }));
  await waitFor(() => expect(m.assign).toHaveBeenCalledWith("op", "cr1"));
  expect(m.update).not.toHaveBeenCalled();
});

it("clears a custom role when a built-in role is picked", async () => {
  m.list.mockResolvedValue(membersRead({ members: [
    { userId: "owner", email: "owner@example.test", role: "owner", acceptedAt: "2026-10-20T12:00:00.000Z", updatedAt: "2026-10-21T12:00:00.000Z" },
    { userId: "op", email: "op@example.test", role: "operator", acceptedAt: "2026-10-20T12:00:00.000Z", updatedAt: "2026-10-21T12:00:00.000Z", customRoleId: "cr1" },
  ] }));
  m.assign.mockResolvedValue({ ok: true, data: { userId: "op", customRoleId: null } });
  show();
  await screen.findByDisplayValue("Deployer without bypass");
  fireEvent.change(screen.getByRole("combobox", { name: "Role for op@example.test" }), { target: { value: "operator" } });
  fireEvent.click(screen.getByRole("button", { name: "Change role" }));
  await waitFor(() => expect(m.assign).toHaveBeenCalledWith("op", null));
  expect(m.update).not.toHaveBeenCalled();
});

it("exports the audit log as CSV through a download", async () => {
  m.exportLog.mockResolvedValue({ ok: true, data: { filename: "v19-audit-30d-2026-12-03.csv", contentType: "text/csv; charset=utf-8", truncated: false, body: "a,b\n" } });
  const createObjectURL = vi.fn(() => "blob:x"); const revoke = vi.fn();
  Object.assign(URL, { createObjectURL, revokeObjectURL: revoke });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  show();
  fireEvent.click(screen.getByRole("tab", { name: "Audit" }));
  fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));
  await waitFor(() => expect(m.exportLog).toHaveBeenCalledWith("csv", 30));
  await screen.findByText(/Saved v19-audit-30d-2026-12-03\.csv/);
  expect(createObjectURL).toHaveBeenCalled();
  expect(click).toHaveBeenCalled();
  click.mockRestore();
});

it("signs a member out everywhere after confirming, and keeps them a member", async () => {
  m.signOut.mockResolvedValue({ ok: true, data: { desktopSessionsEnded: 1 } });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Sign op@example.test out everywhere" }));
  expect(screen.queryByRole("button", { name: "Sign owner@example.test out everywhere" })).toBeNull();
  expect(m.signOut).not.toHaveBeenCalled();
  expect(screen.getByRole("alertdialog", { name: "Confirm sign-out" }).textContent).toMatch(/stay a member/);
  fireEvent.click(within(screen.getByRole("alertdialog", { name: "Confirm sign-out" })).getByRole("button", { name: "Sign out everywhere" }));
  await waitFor(() => expect(m.signOut).toHaveBeenCalledWith({ userId: "op" }));
  expect(await screen.findByText(/Signed Op out of this workspace everywhere \(1 desktop session ended\)/)).toBeTruthy();
  expect(m.remove).not.toHaveBeenCalled();
});

it("lets an owner sign everyone else out, and says plainly when the audit entry wasn't confirmed", async () => {
  m.signOut.mockResolvedValue({ ok: false, error: "audit_unconfirmed" });
  show();
  fireEvent.click(await screen.findByRole("button", { name: "Sign everyone else out" }));
  expect(screen.getByRole("alertdialog", { name: "Confirm sign-out" }).textContent).toMatch(/suspected breach/);
  fireEvent.click(within(screen.getByRole("alertdialog", { name: "Confirm sign-out" })).getByRole("button", { name: "Sign everyone else out" }));
  await waitFor(() => expect(m.signOut).toHaveBeenCalledWith({ everyone: true }));
  expect(await screen.findByText(/Everyone else was signed out, but the audit entry couldn't be confirmed/)).toBeTruthy();
});

it("doesn't offer signing out an owner or everyone to an admin", async () => {
  m.list.mockResolvedValue(membersRead({ currentUserId: "adm", currentRole: "admin" }));
  show({ ...identity, userId: "adm", role: "admin" });
  await screen.findByRole("button", { name: "Sign op@example.test out everywhere" });
  expect(screen.queryByRole("button", { name: "Sign owner@example.test out everywhere" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Sign everyone else out" })).toBeNull();
});
