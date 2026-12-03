/**
 * Role templates (pure, client-safe; used by the cockpit Members page and the desktop app).
 *
 * A template is a job a person does in a regulated release process, mapped onto one existing
 * built-in workspace role. Templates add no new authority: the server checks the built-in role
 * exactly as before. The "can" and "cannot" lines are kept true by a test against the desktop
 * capability matrix (lib/desktop/desktopAuthorization.ts) and the audit-read guard
 * (canReadAuditEvidence in lib/auth/platformAdmin.ts).
 */

export type RoleTemplateId = "auditor" | "approver" | "operator" | "admin";
export type TemplateBaseRole = "read_only" | "security_reviewer" | "operator" | "admin";

export interface RoleTemplate {
  id: RoleTemplateId;
  label: string;
  /** The built-in role the template assigns. */
  role: TemplateBaseRole;
  roleLabel: string;
  summary: string;
  can: readonly string[];
  cannot: readonly string[];
  /** One extra step the template needs after the role is set, if any. */
  nextStep?: string;
}

export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  {
    id: "auditor",
    label: "Auditor",
    role: "read_only",
    roleLabel: "Read-Only",
    summary: "Internal or external auditors who need evidence without any power to change it.",
    can: [
      "See environments, releases, checks and history",
      "Read connected repositories",
      "Read and download the audit log",
      "Download the regulator evidence pack and change report",
    ],
    cannot: ["Approve, deploy or change code", "Change policy, members or connections"],
  },
  {
    id: "approver",
    label: "Approver",
    role: "security_reviewer",
    roleLabel: "Security Reviewer",
    summary: "Change-board members and reviewers who decide on agent actions and deployments.",
    can: [
      "Approve or reject agent actions",
      "Approve deployments for environments whose approver group includes them",
      "Read and download the audit log",
    ],
    cannot: ["Start deployments or change code", "Change policy, members or connections"],
    nextStep: "Add them to the approver group of each environment they should approve.",
  },
  {
    id: "operator",
    label: "Operator",
    role: "operator",
    roleLabel: "Operator",
    summary: "Engineers who ship: they run approved deployments and propose code changes.",
    can: [
      "Start deployments that pass the environment's gates",
      "Create branches and open pull requests",
      "Approve deployments for environments whose approver group includes them",
    ],
    cannot: ["Use the emergency production bypass", "Change policy, members, connections or billing"],
  },
  {
    id: "admin",
    label: "Admin",
    role: "admin",
    roleLabel: "Admin",
    summary: "People who run the workspace: members, policy, connections and billing.",
    can: [
      "Everything an operator can do",
      "Change policy, environments and approval rules",
      "Invite and remove members, manage connections and billing",
      "Use the audited emergency production bypass",
    ],
    cannot: ["Transfer ownership (owner only)"],
  },
] as const;

export function findRoleTemplate(id: string | null | undefined): RoleTemplate | null {
  return ROLE_TEMPLATES.find((t) => t.id === id) ?? null;
}

/** The template a built-in role corresponds to, so member lists can show "Read-Only · Auditor". */
export function templateForRole(role: string | null | undefined): RoleTemplate | null {
  return ROLE_TEMPLATES.find((t) => t.role === role) ?? null;
}
