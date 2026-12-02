import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  cookie: vi.fn(),
  findMembership: vi.fn(),
  upsertMembership: vi.fn(),
  findUser: vi.fn(),
}));

vi.mock("next/headers", () => ({ cookies: async () => ({ get: mocks.cookie }) }));
vi.mock("next-auth", () => ({ getServerSession: mocks.getServerSession }));
vi.mock("@/lib/auth", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({
  prisma: { orgMembership: { findUnique: mocks.findMembership, upsert: mocks.upsertMembership }, user: { findUnique: mocks.findUser } },
}));

import { currentContext } from "@/lib/auth/currentContext";

describe("current workspace authority contract", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.cookie.mockReturnValue(undefined);
    mocks.getServerSession.mockResolvedValue({
      user: { id: "user-1", email: "operator@example.test", roles: ["owner"] },
    });
    // Self-heal bootstrap retry succeeds but finds nothing new by
    // default — individual tests override findMembership's second
    // call to simulate a membership appearing after the retry.
    mocks.upsertMembership.mockResolvedValue(undefined);
    mocks.findUser.mockResolvedValue({ email: "operator@example.test" });
  });

  it("does not recreate ownership for a session whose account no longer exists", async () => {
    mocks.findMembership.mockResolvedValue(null);
    mocks.findUser.mockResolvedValue(null);

    await expect(currentContext()).resolves.toMatchObject({ isAuthenticated: true, roles: [] });
    expect(mocks.upsertMembership).not.toHaveBeenCalled();
  });

  it("does not recreate ownership when the session email no longer matches the account", async () => {
    mocks.findMembership.mockResolvedValue(null);
    mocks.findUser.mockResolvedValue({ email: "someone-else@example.test" });

    await expect(currentContext()).resolves.toMatchObject({ isAuthenticated: true, roles: [] });
    expect(mocks.upsertMembership).not.toHaveBeenCalled();
  });

  it("does not recover workspace authority from a stale login-session role, even after the bootstrap retry finds nothing", async () => {
    mocks.findMembership.mockResolvedValue(null);

    await expect(currentContext()).resolves.toMatchObject({
      isAuthenticated: true,
      roles: [],
    });
    // The self-heal retry must have been attempted (own derived workspace).
    expect(mocks.upsertMembership).toHaveBeenCalledTimes(1);
  });

  it("uses the current durable membership role without needing the bootstrap retry", async () => {
    mocks.findMembership.mockResolvedValue({ role: "admin", acceptedAt: new Date() });

    await expect(currentContext()).resolves.toMatchObject({
      isAuthenticated: true,
      roles: ["admin"],
    });
    expect(mocks.upsertMembership).not.toHaveBeenCalled();
  });

  it("self-heals when the one-time sign-in bootstrap had silently failed", async () => {
    // First lookup (pre-retry) finds nothing — the sign-in bootstrap
    // never created the row. After the retry's upsert, the row exists.
    mocks.findMembership
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ role: "owner", acceptedAt: new Date() });

    await expect(currentContext()).resolves.toMatchObject({
      isAuthenticated: true,
      roles: ["owner"],
    });
    expect(mocks.upsertMembership).toHaveBeenCalledTimes(1);
  });

  it("still returns no roles, fail-closed, when the bootstrap retry itself fails", async () => {
    mocks.findMembership.mockResolvedValue(null);
    mocks.upsertMembership.mockRejectedValue(new Error("db unavailable"));

    await expect(currentContext()).resolves.toMatchObject({
      isAuthenticated: true,
      roles: [],
    });
  });

  it.each(["owner", "admin", "operator"])("does not grant a pending %s membership authority or bootstrap over it", async (role) => {
    mocks.findMembership.mockResolvedValue({ role, acceptedAt: null });
    await expect(currentContext()).resolves.toMatchObject({ isAuthenticated: true, roles: [] });
    expect(mocks.upsertMembership).not.toHaveBeenCalled();
  });

  it("does not grant authority when a pending membership appears during the bootstrap retry", async () => {
    mocks.findMembership.mockResolvedValueOnce(null).mockResolvedValueOnce({ role: "owner", acceptedAt: null });
    await expect(currentContext()).resolves.toMatchObject({ isAuthenticated: true, roles: [] });
    expect(mocks.upsertMembership).toHaveBeenCalledTimes(1);
  });
});

it("uses the selected accepted shared membership instead of personal owner authority", async () => {
  vi.clearAllMocks();
  mocks.getServerSession.mockResolvedValue({ user: { id: "reviewer", email: "reviewer@example.test" } });
  mocks.cookie.mockReturnValue({ value: JSON.stringify({ userId: "reviewer", organizationId: "shared-workspace" }) });
  mocks.findMembership.mockResolvedValue({ role: "security_reviewer", acceptedAt: new Date() });
  expect(await currentContext()).toMatchObject({ organizationId: "shared-workspace", roles: ["security_reviewer"] });
  expect(mocks.findMembership).toHaveBeenCalledWith(expect.objectContaining({ where: { userId_organizationId: { userId: "reviewer", organizationId: "shared-workspace" } } }));
});
it("does not bootstrap ownership or recover role authority for a revoked selected workspace", async () => {
  vi.clearAllMocks();
  mocks.getServerSession.mockResolvedValue({ user: { id: "reviewer", email: "reviewer@example.test" } });
  mocks.cookie.mockReturnValue({ value: JSON.stringify({ userId: "reviewer", organizationId: "shared-workspace" }) });
  mocks.findMembership.mockResolvedValue(null);
  const context = await currentContext();
  expect(context).toMatchObject({ isAuthenticated: true, roles: [] });
  expect(context.organizationId).toBeUndefined();
  expect(mocks.upsertMembership).not.toHaveBeenCalled();
});
