/**
 * Personal data export for one V19 account. Pure; no I/O.
 *
 * Answers a "send me a copy of my data" request on its own. The caller gathers
 * the rows; this shapes them into one JSON document with a SHA-256 over its
 * canonical body so the person can tell the copy wasn't changed. Secrets never
 * enter it: password hashes, two-step secrets, recovery codes, tokens and
 * Stripe IDs are left out by construction, because the input type has no
 * place for them.
 */
import { createHash } from "node:crypto";

export const DATA_EXPORT_ACTION = "support_data_export_sent";
/** One copy a day per account: enough for anyone, and a forged sender can't flood an inbox. */
export const DATA_EXPORT_COOLDOWN_HOURS = 24;

export interface PersonalDataInput {
  generatedAt: string;
  profile: { userId: string; email: string; name: string | null; createdAt: string; emailVerifiedAt: string | null; twoStepEnabled: boolean; signInWithPassword: boolean };
  signInProviders: { provider: string; linkedAt: string }[];
  workspaces: { organizationId: string; role: string; joinedAt: string | null }[];
  supportConversations: { id: string; channel: string; createdAt: string; subject: string | null; messages: { at: string; from: string; text: string }[] }[];
  activity: { at: string; action: string }[];
}

export interface PersonalDataExport extends PersonalDataInput {
  schema: "v19.personal_data_export";
  schemaVersion: 1;
  counts: { signInProviders: number; workspaces: number; supportConversations: number; activity: number };
  notes: string[];
  integrity: { algorithm: "sha256"; hash: string };
}

export function buildPersonalDataExport(input: PersonalDataInput): PersonalDataExport {
  const body = {
    schema: "v19.personal_data_export" as const,
    schemaVersion: 1 as const,
    ...input,
    counts: {
      signInProviders: input.signInProviders.length,
      workspaces: input.workspaces.length,
      supportConversations: input.supportConversations.length,
      activity: input.activity.length,
    },
    notes: [
      "This is the personal data V19 holds about this account.",
      "Workspace content (deployments, approvals, audit records) belongs to each workspace; a workspace owner can export it from the workspace settings.",
      "Passwords, two-step secrets and sign-in tokens are stored only as protected values and are not included.",
      "To delete this account, reply to the email this came with and say so; a person confirms deletions because they can't be undone.",
    ],
  };
  return { ...body, integrity: { algorithm: "sha256", hash: createHash("sha256").update(canonical(body)).digest("hex") } };
}

/** True when a copy was already sent within the cooldown. */
export function recentlyExported(lastSentAt: Date | null, now: Date): boolean {
  return Boolean(lastSentAt && now.getTime() - lastSentAt.getTime() < DATA_EXPORT_COOLDOWN_HOURS * 3_600_000);
}

function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as Record<string, unknown>).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
