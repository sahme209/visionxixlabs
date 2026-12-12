/**
 * Terraform change review: the rule pack, report types and verdict labels. Kept apart from the Terraform reader so
 * Reach (which the desktop app also compiles) imports only these types and labels. Pure: no I/O.
 */

export type TfSeverity = "critical" | "high" | "medium" | "low";
export type TfAction = "block" | "warn" | "off";
export type TfVerdict = "stop" | "look" | "routine" | "not_checked";

export const TF_RULES = {
  "secret-in-code": { severity: "critical", action: "block", label: "Writes a secret into the Terraform files", fix: "A value written here stays in the repository's history and in Terraform's state. Read it from a secret manager or pass it as a sensitive variable at apply time." },
  "open-to-world": { severity: "high", action: "warn", label: "Opens a network rule to the whole internet", fix: "Anyone on the internet can reach what sits behind this rule. Limit the source to the addresses that need it, or put a load balancer or VPN in front." },
  "public-access": { severity: "high", action: "warn", label: "Makes something public", fix: "Check that everyone on the internet is meant to read this. If not, keep it private and give access to named people or services." },
  "iam-wildcard": { severity: "high", action: "warn", label: "Grants very wide permissions", fix: "Whoever holds this can do almost anything in the account. Name the actions and resources that are really needed." },
  "destroy-guard-off": { severity: "high", action: "warn", label: "Takes away a guard against deleting data", fix: "With the guard gone, one apply can delete this and what it holds. Keep the guard unless the deletion is the point of the change, and take a backup first." },
  "data-resource-removed": { severity: "high", action: "warn", label: "Removes a resource that holds data", fix: "Taking a resource out of the files makes Terraform destroy it on the next apply. If it only moved, add a moved block; if it should stay but leave Terraform, add a removed block that keeps it." },
  "state-backend": { severity: "high", action: "warn", label: "Changes where Terraform keeps its state", fix: "If the state is not moved along, Terraform sees an empty world and tries to create everything again. Run terraform init -migrate-state and check the plan before applying." },
  "encryption-off": { severity: "medium", action: "warn", label: "Turns off encryption", fix: "Check that this is intended. Most audits expect data to be encrypted at rest and in transit." },
  "module-moved": { severity: "medium", action: "warn", label: "A module now comes from a different place", fix: "The same module name from another source can be different code. Check that the new source is one your team trusts." },
  "module-unpinned": { severity: "medium", action: "warn", label: "A module has no fixed version", fix: "Without a fixed version each apply can bring different code. Set version (registry) or ?ref=<tag or commit> (git)." },
  "runs-command": { severity: "medium", action: "warn", label: "Runs a command during apply", fix: "The command runs with the credentials of whoever applies. Read it, and prefer a provider resource where one exists." },
} as const satisfies Record<string, { severity: TfSeverity; action: Exclude<TfAction, "off">; label: string; fix: string }>;
export type TfRule = keyof typeof TF_RULES;
export const TF_RULE_IDS = Object.keys(TF_RULES) as TfRule[];

export interface TfFinding {
  rule: TfRule;
  severity: TfSeverity;
  action: Exclude<TfAction, "off">;
  file: string;
  /** Terraform address, e.g. "aws_security_group.web" or "module.vpc"; null for a variables file. */
  address: string | null;
  /** Plain words: what this change does. Never contains a secret's value. */
  why: string;
  fix: string;
}

export interface TfFile {
  path: string;
  state: "read" | "not_checked";
  change: "added" | "changed" | "removed";
  note: string | null;
}

export interface TfReviewReport {
  verdict: TfVerdict;
  files: TfFile[];
  /** Most serious first; only what the change introduces. */
  findings: TfFinding[];
  /** Resource and module blocks in the files that were read: counted in the text, not from a plan. */
  blocks: { added: number; changed: number; removed: number };
  counts: { block: number; warn: number };
  policy: { off: TfRule[]; changed: Array<{ rule: TfRule; action: Exclude<TfAction, "off"> }> };
  sentence: string;
}

export interface TfInputFile {
  path: string;
  /** Text at the live commit; null when the file did not exist there. */
  before: string | null;
  /** Text at the commit under review; null when the change removes the file. */
  after: string | null;
  /** Why the text could not be fetched; the file is then "not checked". */
  unreadable?: string | null;
}

export const TF_VERDICT_LABEL: Record<TfVerdict, string> = {
  stop: "Terraform: policy says stop",
  look: "Terraform: worth a look",
  routine: "Terraform: nothing unusual found",
  not_checked: "Terraform: not checked",
};
