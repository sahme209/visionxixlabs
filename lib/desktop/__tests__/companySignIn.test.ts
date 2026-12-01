import { beforeEach, describe, expect, it, vi } from "vitest";
const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
import { withCompanySignIn } from "../../../desktop/src/lib/desktopPairing";
import { resetManagedPolicyForTests } from "../../../desktop/src/lib/managedPolicyStore";

const link = "https://visionxixlabs.com/desktop/connect?challenge=c1&intent=sign_in";
const policy = (contents: string) => invoke.mockImplementation(async (cmd: string) => (cmd === "get_managed_policy" ? { status: "found", path: "/etc/v19/policy.json", contents } : undefined));

describe("company sign-in from the IT policy", () => {
  beforeEach(() => { resetManagedPolicyForTests(); invoke.mockReset(); });
  it("sends people straight to company sign-in when IT turns it on", async () => {
    policy(JSON.stringify({ companySignIn: true }));
    expect(await withCompanySignIn(link, "sign_in")).toBe(`${link}&signin=company`);
  });
  it("leaves the link alone without the setting, for sign-up, or when the policy is broken", async () => {
    policy(JSON.stringify({ managedBy: "Acme" }));
    expect(await withCompanySignIn(link, "sign_in")).toBe(link);
    resetManagedPolicyForTests(); policy(JSON.stringify({ companySignIn: true }));
    const signUp = link.replace("sign_in", "sign_up");
    expect(await withCompanySignIn(signUp, "sign_up")).toBe(signUp);
    resetManagedPolicyForTests(); policy("not json");
    expect(await withCompanySignIn(link, "sign_in")).toBe(link);
  });
});
