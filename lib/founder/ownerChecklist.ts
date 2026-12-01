/**
 * The founder's own to-do list (pure): the few things only the owner can do, such as signing
 * documents, buying certificates and choosing budgets. Agents run everything else. The list is
 * defined here so every item explains why it matters and how to finish it; the saved state only
 * records which items are done, when and by whom.
 */
import { z } from "zod";

export type ChecklistArea = "trust" | "distribution" | "payments" | "product";
export const AREA_LABEL: Record<ChecklistArea, string> = {
  trust: "Trust and compliance",
  distribution: "Installers and distribution",
  payments: "Payments",
  product: "Product decisions",
};

export interface ChecklistItem {
  key: string;
  area: ChecklistArea;
  title: string;
  /** Why it matters, in one sentence a first-time reader understands. */
  why: string;
  /** How to finish it. */
  how: string;
  /** "now": worth doing soon. "later": wait for the trigger in `when`. */
  timing: "now" | "later";
  /** For later items: what should trigger it. For dated items: the ISO date it is due by. */
  when?: string;
  dueBy?: string;
}

export const OWNER_CHECKLIST: readonly ChecklistItem[] = [
  { key: "sign_security_policies", area: "trust", timing: "now", title: "Sign the seven security policies", why: "Security reviews ask for signed, dated policies before they look at anything else.", how: "Open security-policies/README.md in the project files, read each policy, and add your name and today's date at the end." },
  { key: "w9", area: "trust", timing: "now", title: "Fill in a W-9 for the company", why: "US customers' finance teams need it before they can pay an invoice.", how: "Download Form W-9 from irs.gov, fill it in for the Georgia LLC, sign it and keep the PDF ready to send." },
  { key: "insurance_certificate", area: "trust", timing: "now", title: "Get a certificate of insurance", why: "Enterprise vendor forms ask for cyber and errors-and-omissions cover.", how: "Buy a small cyber plus errors-and-omissions policy from an online broker and download the certificate." },
  { key: "csa_star", area: "trust", timing: "now", title: "Publish the CSA STAR self-assessment", why: "A public STAR Level 1 entry answers most security questionnaires for free.", how: "Create an account on the CSA STAR registry and upload the prepared answers from security-policies/csa-star-caiq-prep.md in the project files." },
  { key: "soc2", area: "trust", timing: "later", when: "When a large buyer requires it", title: "Start a SOC 2 audit", why: "Some large buyers will not sign without a SOC 2 report. It costs about $20,000–60,000.", how: "Pick an auditor and a compliance tool, then run a Type I audit first." },
  { key: "dmca_renewal", area: "trust", timing: "later", when: "Before 29 November 2029", dueBy: "2029-11-29", title: "Renew the DMCA agent registration", why: "Keeps the copyright safe harbour for anything customers upload.", how: "Renew agent DMCA-1087791 on the US Copyright Office DMCA directory." },
  { key: "apple_installer_cert", area: "distribution", timing: "now", title: "Create the Apple Developer ID Installer certificate", why: "Company IT teams push signed .pkg installers through device management; the app certificate alone cannot sign them.", how: "In the Apple Developer account, add a Developer ID Installer certificate and add it to the desktop release secrets." },
  { key: "winget_token", area: "distribution", timing: "now", title: "Add a GitHub token for winget", why: "Lets each Windows release appear in the Windows Package Manager automatically.", how: "Create a fine-grained GitHub token that can open pull requests on the winget package list and save it as a repository secret." },
  { key: "github_app_secret_scanning", area: "distribution", timing: "now", title: "Approve the GitHub App secret scanning permission", why: "V19 can only show customers' secret scanning alerts after you accept the new permission.", how: "Open the V19 GitHub App settings on GitHub and accept the pending permission request." },
  { key: "stripe_ach", area: "payments", timing: "now", title: "Turn on bank transfer payments in Stripe", why: "Large customers pay invoices by bank transfer, not card.", how: "In the Stripe dashboard, open Payment methods and turn on ACH Direct Debit and bank transfers." },
  { key: "v19_ai_budget", area: "product", timing: "later", when: "When customers ask for a hosted V19 model", title: "Choose the GPU budget and base model for V19 AI", why: "Training and hosting V19's own model needs a monthly GPU budget you are comfortable with.", how: "Pick a monthly limit and an open base model; the agents prepare the rest." },
  { key: "walkthrough_videos", area: "product", timing: "now", title: "Record the walkthrough videos", why: "Buyers trust a short real recording more than screenshots.", how: "Record the desktop app on your Mac using the prepared scripts; the branded backdrop is added afterwards." },
];

export const CHECKLIST_KEYS = OWNER_CHECKLIST.map((i) => i.key);

const doneSchema = z.object({ at: z.string().datetime(), by: z.string().min(1).max(320), note: z.string().max(500).optional() }).strict();
export const checklistStateSchema = z.object({ done: z.record(z.string(), doneSchema) }).strict();
export type ChecklistState = z.infer<typeof checklistStateSchema>;
export const EMPTY_CHECKLIST: ChecklistState = { done: {} };

/** Reads a stored state, dropping entries for items that are no longer on the list. */
export function readChecklistState(raw: unknown): ChecklistState {
  const parsed = checklistStateSchema.safeParse(raw);
  if (!parsed.success) return EMPTY_CHECKLIST;
  return { done: Object.fromEntries(Object.entries(parsed.data.done).filter(([k]) => CHECKLIST_KEYS.includes(k))) };
}

/** Marks one item done or not done. Returns null for an unknown item. */
export function setDone(state: ChecklistState, key: string, done: boolean, by: string, now: Date, note?: string): ChecklistState | null {
  if (!CHECKLIST_KEYS.includes(key)) return null;
  const next = { ...state.done };
  if (done) next[key] = { at: now.toISOString(), by, ...(note ? { note } : {}) };
  else delete next[key];
  return { done: next };
}

export interface ChecklistProgress { doneNow: number; totalNow: number; openNow: ChecklistItem[]; later: ChecklistItem[]; overdue: ChecklistItem[] }

/** How far the owner list is, which "now" items are still open and which dated items are past due. */
export function checklistProgress(state: ChecklistState, now: Date): ChecklistProgress {
  const nowItems = OWNER_CHECKLIST.filter((i) => i.timing === "now");
  const today = now.toISOString().slice(0, 10);
  return {
    doneNow: nowItems.filter((i) => state.done[i.key]).length,
    totalNow: nowItems.length,
    openNow: nowItems.filter((i) => !state.done[i.key]),
    later: OWNER_CHECKLIST.filter((i) => i.timing === "later" && !state.done[i.key]),
    overdue: OWNER_CHECKLIST.filter((i) => i.dueBy && i.dueBy < today && !state.done[i.key]),
  };
}
