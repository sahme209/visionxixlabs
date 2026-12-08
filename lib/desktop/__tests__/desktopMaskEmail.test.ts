import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { maskEmail } from "../../../desktop/src/views/SettingsView";

// "Hide email address" says it shows only the first two letters; the Mac round found Permissions
// still showing the full address on your own row.
describe("maskEmail", () => {
  it("keeps the first two letters and the domain", () => {
    expect(maskEmail("samir@visionxixlabs.com")).toBe("sa••••@visionxixlabs.com");
  });
  it("leaves text that isn't an email alone", () => {
    expect(maskEmail("Administrator key, no email")).toBe("Administrator key, no email");
  });
});
