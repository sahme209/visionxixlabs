import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
import { slugFromName } from "../../../desktop/src/views/SettingsView";

describe("environment slug from its display name", () => {
  it("lowercases, joins words with single hyphens and trims the ends", () => {
    expect(slugFromName("EU Production")).toBe("eu-production");
    expect(slugFromName("  Staging (blue) ")).toBe("staging-blue");
    expect(slugFromName("QA_2")).toBe("qa-2");
    expect(slugFromName("")).toBe("");
  });
  it("keeps to the 32-character rule without a trailing hyphen", () => {
    const slug = slugFromName("a very long environment name for the payments team");
    expect(slug.length).toBeLessThanOrEqual(32);
    expect(slug).toMatch(/^[a-z0-9][a-z0-9-]{0,31}$/);
    expect(slug.endsWith("-")).toBe(false);
  });
});
