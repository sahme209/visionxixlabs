import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/desktop/desktopSession", () => ({ listActiveSessions: vi.fn(async () => []) }));

import { evaluatePairingPolicy } from "@/lib/desktop/desktopAuthPolicy";
import type { CurrentContext } from "@/lib/auth/currentContext";

const request = { deviceFingerprint: "c18a36e7-4aad-496b-84af-a2aa3736dc68", deviceLabel: "MacIntel · V19" };
const ctx = (roles: string[]) => ({ isAuthenticated: true, userId: "usr_1", organizationId: "ws_1", roles }) as unknown as CurrentContext;

describe("desktop pairing requires workspace membership", () => {
  it("refuses an identity with no accepted membership (e.g. a deleted account's live browser session)", async () => {
    await expect(evaluatePairingPolicy(ctx([]), request)).resolves.toMatchObject({ allowed: false, code: "desktop.auth.no_workspace_access" });
  });

  it("allows a member", async () => {
    await expect(evaluatePairingPolicy(ctx(["owner"]), request)).resolves.toEqual({ allowed: true });
  });
});
