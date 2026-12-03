import { describe, expect, it } from "vitest";
import { mailDomain, workspaceAudience, workspaceAudienceFromChoice } from "../workspaceAudience";
import { companyDomain } from "@/lib/billing/switchCredit";
import { audienceFunnels } from "@/lib/founder/business";

describe("workspaceAudience", () => {
  it("labels personal-mail owners personal and other domains company", () => {
    expect(workspaceAudience("sam@gmail.com")).toBe("personal");
    expect(workspaceAudience("Dev@Outlook.COM")).toBe("personal");
    expect(workspaceAudience("ops@acme-bank.co.uk")).toBe("company");
  });

  it("never guesses without a usable address", () => {
    expect(workspaceAudience(null)).toBe("unknown");
    expect(workspaceAudience("not-an-email")).toBe("unknown");
    expect(workspaceAudience("@gmail.com")).toBe("unknown");
    expect(mailDomain("a@b")).toBeNull();
  });

  it("keeps the switch-credit company domain rule unchanged", () => {
    expect(companyDomain("ops@acme.com", true)).toBe("acme.com");
    expect(companyDomain("ops@acme.com", false)).toBeNull();
    expect(companyDomain("sam@gmail.com", true)).toBeNull();
    expect(companyDomain("broken", true)).toBeNull();
  });
});

describe("audienceFunnels", () => {
  it("counts each workspace only in its own audience and leaves unknown out", () => {
    const audience: Record<string, "personal" | "company" | "unknown"> = { a: "personal", b: "personal", c: "company", d: "unknown" };
    const f = audienceFunnels(["a", "b", "c", "d"], (o) => audience[o], [
      { label: "Workspaces", reached: null },
      { label: "Invited a teammate", reached: new Set(["a", "c", "d"]) },
    ]);
    expect(f.personal.steps).toEqual([{ label: "Workspaces", count: 2, pct: 100 }, { label: "Invited a teammate", count: 1, pct: 50 }]);
    expect(f.company.steps[1]).toEqual({ label: "Invited a teammate", count: 1, pct: 100 });
    expect(f.unknown).toBe(1);
  });

  it("shows no percentage for an empty audience", () => {
    const f = audienceFunnels(["c"], () => "company", [{ label: "Workspaces", reached: null }]);
    expect(f.personal.steps[0]).toEqual({ label: "Workspaces", count: 0, pct: null });
  });
});

describe("workspaceAudienceFromChoice", () => {
  it("follows the sign-up choice over the email domain", () => {
    expect(workspaceAudienceFromChoice("Acme Bank", "sam@gmail.com")).toBe("company");
    expect(workspaceAudienceFromChoice("Personal workspace", "ops@acme-bank.com")).toBe("personal");
  });
  it("falls back to the owner's email when no choice was saved", () => {
    expect(workspaceAudienceFromChoice(null, "sam@gmail.com")).toBe("personal");
    expect(workspaceAudienceFromChoice("  ", "ops@acme-bank.com")).toBe("company");
    expect(workspaceAudienceFromChoice(undefined, null)).toBe("unknown");
  });
});
