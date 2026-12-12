/**
 * What a person who was invited into a workspace sees first. Owners and admins get the setup
 * steps (firstDeploySteps.ts); everyone else gets this instead: the job their role was given,
 * what it can and cannot do (the same lines as the role templates on Members, which a test keeps
 * true against the capability matrix), where they stand on Production, and where to start.
 * Pure. Nothing here grants anything; the server checks the role exactly as before.
 */
import { ROLE_TEMPLATES, type RoleTemplateId } from "../members/roleTemplates";

export interface MemberStartFacts {
  role: string;
  /** In Production's approver pool. null when it could not be read (then nothing is said about it). */
  canApproveProduction: boolean | null;
  /** Production's approver group, when it names one. */
  approverGroup: string | null;
  /** An owner to ask, by name. null when none could be read. */
  ownerName: string | null;
  /** Owner setup steps done and their total; null when they could not be read. */
  setup: { done: number; total: number } | null;
}

export interface MemberStartAction {
  id: "approvals" | "deploy" | "audit";
  label: string;
  detail: string;
  /** Cockpit page. */
  href: string;
  /** Where the desktop app opens it: its Deployments view, or the cockpit page in the browser. */
  desktop: "deployments" | "cockpit";
}

export interface MemberStart {
  template: Exclude<RoleTemplateId, "admin">;
  title: string;
  summary: string;
  can: readonly string[];
  cannot: readonly string[];
  /** Where this person stands on Production, or null when there is nothing certain to say. */
  production: string | null;
  /** Said while the owners' setup is unfinished, so an empty workspace does not read as broken. */
  waiting: string | null;
  actions: readonly MemberStartAction[];
}

const TEMPLATE_OF: Record<string, MemberStart["template"]> = { read_only: "auditor", security_reviewer: "approver", operator: "operator" };

const ACTIONS: Record<MemberStart["template"], readonly MemberStartAction[]> = {
  approver: [
    { id: "approvals", label: "Open Approvals", detail: "Deployments and agent actions waiting for a decision. Each shows the exact change before you decide.", href: "/control/governance", desktop: "deployments" },
    { id: "audit", label: "Open the audit log", detail: "Every decision, yours included, with who, what and when.", href: "/control/audit-security", desktop: "cockpit" },
  ],
  operator: [
    { id: "deploy", label: "Open Deploy", detail: "Pick a repository and an environment. V19 checks readiness first and keeps a receipt.", href: "/control/runs", desktop: "deployments" },
  ],
  auditor: [
    { id: "audit", label: "Open the audit log", detail: "Read and download the audit log, the evidence pack and the change report.", href: "/control/audit-security", desktop: "cockpit" },
  ],
};

const SUMMARY: Record<MemberStart["template"], string> = {
  approver: "You decide on deployments and agent actions other people start. You see the exact change first, and your decision is recorded.",
  operator: "You deploy and roll back. V19 checks each deployment first and keeps a receipt of what went out.",
  auditor: "You can read everything and change nothing: the evidence is yours to download, and nothing you do alters it.",
};

function productionLine(template: MemberStart["template"], f: MemberStartFacts): string | null {
  if (template === "auditor" || f.canApproveProduction === null) return null;
  const through = f.approverGroup ? ` as a member of ${f.approverGroup}` : "";
  const ask = f.ownerName ?? "An owner";
  if (template === "approver") {
    return f.canApproveProduction
      ? `You can approve Production deployments${through}. You are asked when someone else deploys.`
      : `You cannot approve Production yet. ${ask} adds you to ${f.approverGroup ?? "its approver group"}; until then you can decide on agent actions.`;
  }
  return "When Production needs an approval, it comes from someone other than you. You never approve your own deployment.";
}

/** null for owners and admins (they get the setup steps) and for roles with no template. */
export function memberStart(f: MemberStartFacts): MemberStart | null {
  const template = TEMPLATE_OF[f.role];
  if (!template) return null;
  const t = ROLE_TEMPLATES.find((x) => x.id === template)!;
  const unfinished = f.setup && f.setup.done < f.setup.total;
  return {
    template,
    title: `You joined as ${template === "operator" ? "an Operator" : template === "approver" ? "an Approver" : "an Auditor"}`,
    summary: SUMMARY[template],
    can: t.can,
    cannot: t.cannot,
    production: productionLine(template, f),
    waiting: unfinished ? `This workspace is still being set up (${f.setup!.done} of ${f.setup!.total} steps done). ${f.ownerName ?? "An owner"} finishes it; some pages stay empty until then.` : null,
    actions: ACTIONS[template],
  };
}
