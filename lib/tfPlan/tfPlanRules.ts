/**
 * Terraform plan review: the rule pack, the facts V19 keeps from a plan, the report types and labels. Kept apart
 * from the plan reader so Reach (which the desktop app also compiles) imports only these types and labels.
 * Pure, no imports.
 *
 * A plan is what Terraform (or OpenTofu) itself says it will create, change, replace and destroy: `terraform show
 * -json` of a saved plan, sent by the customer's CI. V19 never runs Terraform and never stores the plan: it keeps the
 * resource addresses, the action on each, the names of changed attributes (never values) and what its rules found.
 */

export type TfPlanSeverity = "critical" | "high" | "medium" | "low";
export type TfPlanAction = "block" | "warn" | "off";
export type TfPlanVerdict = "stop" | "look" | "routine" | "not_checked";
export type TfPlanTool = "terraform" | "opentofu";
export type TfResourceAction = "create" | "update" | "replace" | "delete" | "read" | "move" | "import" | "forget";

/**
 * Rule ids shared with the Terraform file review (open-to-world, public-access, iam-wildcard, destroy-guard-off,
 * encryption-off) mean the same thing, so one environment tag (tf-block|tf-warn|tf-off:<rule>) tunes both.
 */
export const TF_PLAN_RULES = {
  "data-destroyed": { severity: "critical", action: "block", label: "Destroys a resource that holds data", fix: "Whatever this resource holds is gone after the apply. If it only moved, add a moved block; if it should stay, put it back in the files; if the deletion is the point, take a backup first." },
  "data-replaced": { severity: "critical", action: "block", label: "Replaces a resource that holds data", fix: "Replacing means destroying and creating it again empty. Read why Terraform replaces it below; often one attribute can be changed in place another way, or a backup and restore is needed." },
  "mass-destroy": { severity: "high", action: "warn", label: "Destroys or replaces many resources at once", fix: "Check this is intended before applying. A moved state, a renamed module or a changed count often looks like this by accident." },
  "open-to-world": { severity: "high", action: "warn", label: "Opens a network rule to the whole internet", fix: "Anyone on the internet can reach what sits behind this rule. Limit the source to the addresses that need it, or put a load balancer or VPN in front." },
  "public-access": { severity: "high", action: "warn", label: "Makes something public", fix: "Check that everyone on the internet is meant to read this. If not, keep it private and give access to named people or services." },
  "iam-wildcard": { severity: "high", action: "warn", label: "Grants very wide permissions", fix: "Whoever holds this can do almost anything. Name the actions and resources that are really needed." },
  "destroy-guard-off": { severity: "high", action: "warn", label: "Takes away a guard against deleting data", fix: "With the guard gone, one apply can delete this and what it holds. Keep the guard unless the deletion is the point of the change, and take a backup first." },
  "encryption-off": { severity: "medium", action: "warn", label: "Turns off encryption", fix: "Check that this is intended. Most audits expect data to be encrypted at rest and in transit." },
  "drift-found": { severity: "medium", action: "warn", label: "Something was changed outside Terraform", fix: "The live resources no longer match the last apply. This plan will put them back as the files say; find out who changed them and why before overwriting it." },
  "plan-incomplete": { severity: "high", action: "warn", label: "The plan is not the whole change", fix: "Terraform stopped early or could not plan everything (an error, or -target). Fix the error and plan the whole configuration before applying." },
} as const satisfies Record<string, { severity: TfPlanSeverity; action: Exclude<TfPlanAction, "off">; label: string; fix: string }>;
export type TfPlanRule = keyof typeof TF_PLAN_RULES;
export const TF_PLAN_RULE_IDS = Object.keys(TF_PLAN_RULES) as TfPlanRule[];

/** What a rule saw in the plan, kept without values: the address and plain words. */
export interface TfPlanSignal { rule: TfPlanRule; address: string | null; why: string }

export interface TfPlanResource {
  address: string;
  type: string;
  action: TfResourceAction;
  /** Names of top-level attributes that change, values never kept. */
  changed: string[];
  /** Attributes that force a replacement (from replace_paths). */
  replaceBecause: string[];
  /** Terraform's own reason (action_reason), e.g. "replace_because_cannot_update". */
  reason: string | null;
  previousAddress: string | null;
}

export interface TfPlanCounts { create: number; update: number; replace: number; delete: number; read: number; move: number; import: number; forget: number }

/** What V19 keeps from one plan CI sent. No attribute value from the plan is in here. */
export interface TfPlanFacts {
  repository: string;
  commit: string;
  /** Folder Terraform ran in, "." for the repository root. */
  root: string;
  /** Terraform workspace, when CI said; null means default. */
  workspace: string | null;
  /** The V19 environment this plan is for (its slug), when CI said; null means not said. */
  environment: string | null;
  tool: TfPlanTool;
  toolVersion: string | null;
  complete: boolean;
  errored: boolean;
  counts: TfPlanCounts;
  /** Destroys and replaces first, then creates, updates, the rest; at most TF_PLAN_MAX_KEPT. */
  resources: TfPlanResource[];
  /** True when more resources changed than were kept. */
  truncated: boolean;
  drift: { count: number; addresses: string[] };
  /** Values Terraform will only know after apply (after_unknown), counted across resources. */
  unknownValues: number;
  outputsChanged: string[];
  signals: TfPlanSignal[];
}

export const TF_PLAN_MAX_KEPT = 300;

/** One stored plan, as Reach reads it. */
export interface TfPlanRecord { facts: TfPlanFacts; receivedAt: string; digest: string }

export interface TfPlanFinding {
  rule: TfPlanRule;
  severity: TfPlanSeverity;
  action: Exclude<TfPlanAction, "off">;
  /** Root folder (and workspace) the plan came from. */
  plan: string;
  address: string | null;
  why: string;
  fix: string;
}

export interface TfPlanReport {
  verdict: TfPlanVerdict;
  /** The plans read for this environment, one per root folder and workspace. */
  plans: Array<{ root: string; workspace: string | null; environment: string | null; tool: TfPlanTool; toolVersion: string | null; counts: TfPlanCounts; complete: boolean; errored: boolean; receivedAt: string; digest: string; stale: boolean }>;
  /** Plans CI sent for this commit but for other environments; they say nothing about this one. */
  otherEnvironments: string[];
  counts: TfPlanCounts;
  /** Most serious first. */
  findings: TfPlanFinding[];
  /** Destroys and replaces first. */
  resources: Array<TfPlanResource & { plan: string }>;
  policy: { off: TfPlanRule[]; changed: Array<{ rule: TfPlanRule; action: Exclude<TfPlanAction, "off"> }> };
  sentence: string;
}

export const TF_PLAN_VERDICT_LABEL: Record<TfPlanVerdict, string> = {
  stop: "Terraform plan: policy says stop",
  look: "Terraform plan: worth a look",
  routine: "Terraform plan: nothing unusual found",
  not_checked: "Terraform plan: not checked",
};

/** Short labels for the node in Reach's code lane, where space is tight. */
export const TF_PLAN_NODE_LABEL: Record<TfPlanVerdict, string> = {
  stop: "Plan: policy says stop",
  look: "Plan: worth a look",
  routine: "Plan: nothing unusual",
  not_checked: "Plan: not checked",
};

export const TF_ACTION_WORD: Record<TfResourceAction, string> = {
  create: "create", update: "change", replace: "replace", delete: "destroy", read: "read", move: "move", import: "import", forget: "forget",
};

/** "3 to create, 1 to change, 1 to destroy" — only actions that happen; "no changes" when nothing does. */
export function tfPlanCountsWords(c: TfPlanCounts): string {
  const parts = [
    c.create ? `${c.create} to create` : null, c.update ? `${c.update} to change` : null, c.replace ? `${c.replace} to replace` : null,
    c.delete ? `${c.delete} to destroy` : null, c.import ? `${c.import} to import` : null, c.move ? `${c.move} to move` : null, c.forget ? `${c.forget} to forget` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "no changes";
}
