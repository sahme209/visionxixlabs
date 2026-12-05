import { describe, expect, it } from "vitest";
import { requirementsFor } from "../mergeRequirements";
import type { MergeCheckVerdict } from "../mergeCheck";

const rule = { branchPattern: "main", environmentName: "Production", requireChangeTicket: true, requireTestsPassing: true, requiredCheckNames: [], requireCodeOwners: true };
const verdict = (reasons: MergeCheckVerdict["reasons"], extra: Partial<MergeCheckVerdict> = {}): MergeCheckVerdict => ({ state: reasons.length ? "pending" : "success", description: "", reasons, environments: ["Production"], ...extra });

describe("requirementsFor", () => {
  it("lists one line per rule with what's missing", () => {
    const items = requirementsFor({ rules: [rule], environments: ["Production"], verdict: verdict(["approval_missing", "tests_pending", "change_ticket_missing", "code_owner_approval_missing"], { filesWaitingForOwners: ["a.ts", "b.ts"] }) });
    expect(items.map((item) => [item.label, item.state])).toEqual([["Review", "waiting"], ["Code owners", "waiting"], ["Change ticket", "failed"], ["Tests", "waiting"]]);
    expect(items[1].detail).toBe("2 file(s) still need their owner's approval");
  });

  it("shows everything done, and where the approval came from", () => {
    const items = requirementsFor({ rules: [rule], environments: ["Production"], verdict: verdict([], { approvedIn: "v19" }) });
    expect(items.every((item) => item.state === "ok")).toBe(true);
    expect(items[0].detail).toBe("Approved in V19 for every environment");
  });

  it("explains an approval that didn't count, and an unreadable commit list", () => {
    const ignored = requirementsFor({ rules: [rule], environments: ["Production"], verdict: verdict(["approval_from_contributor"], { ignoredApprovals: ["lee"] }) });
    expect(ignored[0]).toMatchObject({ label: "Review", state: "waiting" });
    expect(ignored[0].detail).toMatch(/^lee wrote or committed part of this change/);
    const unreadable = requirementsFor({ rules: [rule], environments: ["Production"], verdict: verdict(["contributors_unverifiable"]) });
    expect(unreadable[0]).toMatchObject({ label: "Review", state: "failed" });
  });

  it("is empty when no rule applies or the pull request is closed", () => {
    expect(requirementsFor({ rules: [rule], environments: [], verdict: verdict([]) })).toEqual([]);
    expect(requirementsFor({ rules: [rule], environments: ["Production"], verdict: null })).toEqual([]);
  });
});
