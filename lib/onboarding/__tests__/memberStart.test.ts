import { describe, expect, it } from "vitest";
import { memberStart, type MemberStartFacts } from "../memberStart";
import { ROLE_TEMPLATES } from "../../members/roleTemplates";

const facts = (over: Partial<MemberStartFacts>): MemberStartFacts => ({ role: "operator", canApproveProduction: false, approverGroup: null, ownerName: "Dana Reyes", setup: { done: 4, total: 4 }, ...over });

describe("memberStart", () => {
  it("is only for invited roles: owners and admins get the setup steps, other roles nothing", () => {
    for (const role of ["owner", "admin", "finance_viewer", "", "made_up"]) expect(memberStart(facts({ role }))).toBeNull();
  });

  it("shows the same can and cannot lines as the role template the person was invited with", () => {
    for (const [role, id] of [["read_only", "auditor"], ["security_reviewer", "approver"], ["operator", "operator"]] as const) {
      const start = memberStart(facts({ role }))!;
      const template = ROLE_TEMPLATES.find((t) => t.id === id)!;
      expect(template.role).toBe(role);
      expect(start.template).toBe(id);
      expect(start.can).toEqual(template.can);
      expect(start.cannot).toEqual(template.cannot);
      expect(start.actions.length).toBeGreaterThan(0);
    }
  });

  it("tells an approver whether they can approve Production, and who can let them", () => {
    expect(memberStart(facts({ role: "security_reviewer", canApproveProduction: true, approverGroup: "Production approvers" }))!.production)
      .toBe("You can approve Production deployments as a member of Production approvers. You are asked when someone else deploys.");
    expect(memberStart(facts({ role: "security_reviewer", canApproveProduction: false, approverGroup: "Production approvers" }))!.production)
      .toBe("You cannot approve Production yet. Dana Reyes adds you to Production approvers; until then you can decide on agent actions.");
    expect(memberStart(facts({ role: "security_reviewer", canApproveProduction: false, ownerName: null }))!.production)
      .toMatch(/^You cannot approve Production yet\. An owner adds you to its approver group;/);
  });

  it("says nothing about Production when it could not be read, and never to an auditor", () => {
    expect(memberStart(facts({ role: "security_reviewer", canApproveProduction: null }))!.production).toBeNull();
    expect(memberStart(facts({ role: "operator", canApproveProduction: null }))!.production).toBeNull();
    expect(memberStart(facts({ role: "read_only", canApproveProduction: true }))!.production).toBeNull();
  });

  it("never tells an operator they approve", () => {
    expect(memberStart(facts({ role: "operator", canApproveProduction: true }))!.production).toMatch(/someone other than you/);
  });

  it("explains an unfinished workspace instead of leaving empty pages unexplained", () => {
    expect(memberStart(facts({ setup: { done: 1, total: 4 } }))!.waiting).toBe("This workspace is still being set up (1 of 4 steps done). Dana Reyes finishes it; some pages stay empty until then.");
    expect(memberStart(facts({ setup: { done: 4, total: 4 } }))!.waiting).toBeNull();
    expect(memberStart(facts({ setup: null }))!.waiting).toBeNull();
  });

  it("opens Approvals and Deploy inside the desktop app and the audit log in the cockpit", () => {
    const where = (role: string) => memberStart(facts({ role }))!.actions.map((a) => [a.id, a.desktop, a.href]);
    expect(where("security_reviewer")).toEqual([["approvals", "deployments", "/control/governance"], ["audit", "cockpit", "/control/audit-security"]]);
    expect(where("operator")).toEqual([["deploy", "deployments", "/control/runs"]]);
    expect(where("read_only")).toEqual([["audit", "cockpit", "/control/audit-security"]]);
  });
});
