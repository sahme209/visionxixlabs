/** V19 Flags words shared by the cockpit and the desktop app. Pure; safe on the client. */

export const FLAG_STATUS_LABEL: Record<string, string> = {
  scheduled: "scheduled",
  awaiting_approval: "waiting for approval",
  rolling_out: "rolling out",
  applied: "done",
  blocked: "refused",
  reverted: "returned automatically",
  canceled: "stopped",
};

export const PLAN_PRESETS: ReadonlyArray<{ id: string; label: string; steps: number[]; stepMinutes: number }> = [
  { id: "gradual", label: "10% → 50% → 100%, 15 minutes apart", steps: [10, 50, 100], stepMinutes: 15 },
  { id: "slow", label: "5% → 25% → 50% → 100%, 1 hour apart", steps: [5, 25, 50, 100], stepMinutes: 60 },
  { id: "all", label: "Everyone at once", steps: [100], stepMinutes: 0 },
];

const ERROR_TEXT: Record<string, string> = {
  flag_change_role_required: "Only owners, admins and operators can create or change flags.",
  flag_key_invalid: "Use lowercase letters, numbers, dots, dashes or underscores for the key (up to 63).",
  flag_key_taken: "A flag with that key already exists.",
  flag_name_required: "Give the flag a name.",
  reason_required: "Say why in at least 10 characters.",
  flag_already_off: "The flag is already off there.",
  rollout_in_progress: "A rollout of this flag is already running there. Turn it off or let it finish first.",
  targeting_invalid: "The audience could not be read. Check the lists and the rule.",
  targeting_keys_invalid: "Use up to 200 keys in each list, each up to 128 characters.",
  targeting_rules_invalid: "Check the rule: an attribute name, a comparison and at least one value (up to 5 rules, 50 values each).",
  targeting_key_in_both_lists: "A key can't be in both Always and Never.",
  flip_not_open: "That change has already finished.",
  first_stage_too_wide: "This environment allows a smaller first step. Choose a gradual rollout.",
  deployment_freeze_active: "A deployment freeze is on in this environment.",
  outside_change_window: "This environment is outside its change window.",
  change_ticket_required: "This environment needs an approved change ticket.",
  approval_rejected: "The approval was rejected.",
  approval_expired: "Nobody approved it in time.",
  tenant_archived: "This environment's tenant is archived.",
  flags_unavailable: "Flags could not be saved. Try again.",
  network: "V19 could not be reached. Try again.",
};

export function flagsErrorText(code: string | undefined, detail?: string): string {
  const base = (code && ERROR_TEXT[code]) || (code ? code.replace(/_/g, " ") : "Something went wrong.");
  return detail && !ERROR_TEXT[code ?? ""] ? `${base}: ${detail}` : base;
}

/** The "Who gets it" part of a flip form. Empty fields mean everyone. */
export interface AudienceDraft { always: string; never: string; attribute: string; op: "in" | "not_in" | "starts_with" | "ends_with"; values: string }
export const EMPTY_AUDIENCE: AudienceDraft = { always: "", never: "", attribute: "", op: "in", values: "" };
export const AUDIENCE_OPS: ReadonlyArray<{ id: AudienceDraft["op"]; label: string }> = [
  { id: "in", label: "is one of" }, { id: "not_in", label: "is not one of" }, { id: "starts_with", label: "starts with" }, { id: "ends_with", label: "ends with" },
];
const splitKeys = (text: string): string[] => [...new Set(text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean))];

/** The audience to send with a flip, or undefined for everyone. The server checks it again. */
export function audienceFromDraft(d: AudienceDraft): { include: string[]; exclude: string[]; rules: Array<{ attribute: string; op: AudienceDraft["op"]; values: string[] }> } | undefined {
  const include = splitKeys(d.always), exclude = splitKeys(d.never), values = splitKeys(d.values), attribute = d.attribute.trim();
  const rules = attribute && values.length ? [{ attribute, op: d.op, values }] : [];
  return include.length || exclude.length || rules.length ? { include, exclude, rules } : undefined;
}

/** Fill the form from what is served now. The form edits one attribute rule; more rules come from the API. */
export function audienceDraftOf(t: { include: string[]; exclude: string[]; rules: Array<{ attribute: string; op: AudienceDraft["op"]; values: string[] }> } | null | undefined): AudienceDraft {
  if (!t) return EMPTY_AUDIENCE;
  const r = t.rules[0];
  return { always: t.include.join(", "), never: t.exclude.join(", "), attribute: r?.attribute ?? "", op: r?.op ?? "in", values: r ? r.values.join(", ") : "" };
}
