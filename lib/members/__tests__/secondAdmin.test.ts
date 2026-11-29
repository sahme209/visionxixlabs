import { describe, expect, it } from "vitest";
import { acceptedAdmins, secondAdminPrompt } from "../secondAdmin";

const at = new Date("2026-11-01");
describe("second admin prompt", () => {
  it("shows until a second owner or admin has accepted", () => {
    expect(secondAdminPrompt([{ role: "owner", acceptedAt: at }])).toEqual({ show: true, pendingAdminInvites: 0 });
    expect(secondAdminPrompt([{ role: "owner", acceptedAt: at }, { role: "admin", acceptedAt: null }])).toEqual({ show: true, pendingAdminInvites: 1 });
    expect(secondAdminPrompt([{ role: "owner", acceptedAt: at }, { role: "member", acceptedAt: at }]).show).toBe(true);
    expect(secondAdminPrompt([{ role: "owner", acceptedAt: at }, { role: "admin", acceptedAt: at }]).show).toBe(false);
    expect(acceptedAdmins([{ role: "owner", acceptedAt: at }, { role: "owner", acceptedAt: at }])).toBe(2);
  });
});
