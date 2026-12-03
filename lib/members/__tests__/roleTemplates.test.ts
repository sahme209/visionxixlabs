import { describe, expect, it } from "vitest";
import { ROLE_TEMPLATES, findRoleTemplate, templateForRole } from "../roleTemplates";
import { capabilitiesForRole } from "@/lib/desktop/desktopAuthorization";
import { ASSIGNABLE_ROLES, ROLE_LABEL } from "@/lib/workforce/domains/inviteLinks";
import { canDecideApprovals, canReadAuditEvidence, isAdminOrOwner } from "@/lib/auth/platformAdmin";

const caps = (role: (typeof ROLE_TEMPLATES)[number]["role"]) => capabilitiesForRole(role);
const nobody = undefined;

describe("role templates", () => {
  it("has the four templates, each on an assignable built-in role with the role's real label", () => {
    expect(ROLE_TEMPLATES.map((t) => t.id)).toEqual(["auditor", "approver", "operator", "admin"]);
    for (const t of ROLE_TEMPLATES) {
      expect(ASSIGNABLE_ROLES).toContain(t.role);
      expect(t.roleLabel).toBe(ROLE_LABEL[t.role].label);
    }
    expect(new Set(ROLE_TEMPLATES.map((t) => t.role)).size).toBe(4);
  });

  it("auditor is read-only plus audit evidence, with no way to change anything", () => {
    const auditor = findRoleTemplate("auditor")!;
    expect(caps(auditor.role).sort()).toEqual(["github:read", "workspace:read"]);
    expect(canReadAuditEvidence({ email: nobody, roles: [auditor.role] })).toBe(true);
    expect(canDecideApprovals({ email: nobody, roles: [auditor.role] })).toBe(false);
    expect(isAdminOrOwner({ email: nobody, roles: [auditor.role] })).toBe(false);
  });

  it("approver approves and reads audit but cannot deploy or write code", () => {
    const r = findRoleTemplate("approver")!.role;
    expect(caps(r)).toContain("agent:approve");
    expect(caps(r)).not.toContain("deploy:execute");
    expect(caps(r)).not.toContain("github:write");
    expect(canReadAuditEvidence({ email: nobody, roles: [r] })).toBe(true);
    expect(canDecideApprovals({ email: nobody, roles: [r] })).toBe(true);
  });

  it("operator deploys and writes code but has no bypass, policy, members or audit export", () => {
    const r = findRoleTemplate("operator")!.role;
    expect(caps(r)).toEqual(expect.arrayContaining(["deploy:execute", "github:write"]));
    for (const c of ["deploy:production_bypass", "policy:manage", "members:manage", "connections:manage"] as const) expect(caps(r)).not.toContain(c);
    expect(canReadAuditEvidence({ email: nobody, roles: [r] })).toBe(false);
    expect(isAdminOrOwner({ email: nobody, roles: [r] })).toBe(false);
  });

  it("admin manages the workspace and billing", () => {
    const r = findRoleTemplate("admin")!.role;
    expect(caps(r)).toEqual(expect.arrayContaining(["members:manage", "policy:manage", "connections:manage", "deploy:production_bypass"]));
    expect(isAdminOrOwner({ email: nobody, roles: [r] })).toBe(true);
  });

  it("maps built-in roles back to templates and ignores unknown ids", () => {
    expect(templateForRole("read_only")?.id).toBe("auditor");
    expect(templateForRole("security_reviewer")?.id).toBe("approver");
    expect(templateForRole("finance_viewer")).toBeNull();
    expect(templateForRole("owner")).toBeNull();
    expect(findRoleTemplate("superuser")).toBeNull();
  });

  it("audit evidence stays closed to operators, finance viewers and empty roles", () => {
    expect(canReadAuditEvidence({ email: nobody, roles: ["finance_viewer"] })).toBe(false);
    expect(canReadAuditEvidence({ email: nobody, roles: [] })).toBe(false);
    expect(canReadAuditEvidence({ email: nobody, roles: ["owner"] })).toBe(true);
  });
});
