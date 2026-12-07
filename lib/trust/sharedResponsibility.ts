/**
 * Shared responsibility for the hosted V19 service: for each security area, what V19 does, what
 * your team does, and what changes if you run your own V19 server (preview). Security reviewers ask
 * for this split in almost every vendor review.
 *
 * Rules: say only what the product and our policies do today. Each row names the controls in the
 * control library it rests on, and the page shows each control's real status, so a row can never
 * look stronger than the control behind it (a test enforces that every id exists).
 */
import { TRUST_CONTROLS, controlStatusLabel, type ControlStatus } from "./controlLibrary";

export const SHARED_RESPONSIBILITY_LAST_REVIEWED = "7 December 2026";
export const SHARED_RESPONSIBILITY_PATH = "/trust/responsibility";
export const SHARED_RESPONSIBILITY_CSV_PATH = "/trust/responsibility.csv";

export interface ResponsibilityRow {
  readonly id: string;
  readonly area: string;
  readonly v19: string;
  readonly you: string;
  readonly selfHosted: string;
  /** Control library ids this row rests on. */
  readonly controls: ReadonlyArray<string>;
}

export const SHARED_RESPONSIBILITY: ReadonlyArray<ResponsibilityRow> = [
  {
    id: "infrastructure", area: "Hosting and physical security",
    v19: "Runs the hosted service on Vercel and Neon (AWS us-east-1), and V19-run servers and the sealed archive on AWS us-east-2 from 2026-12-21. Physical and network security come from those providers, which publish their own SOC 2 reports.",
    you: "Nothing for the hosted service.",
    selfHosted: "You run, secure and monitor the server, its network and its database.",
    controls: ["INF-04"],
  },
  {
    id: "encryption", area: "Encryption",
    v19: "TLS for all traffic, provider encryption at rest for the database, and AES-256-GCM for stored connector credentials, AI provider keys and V19 Secrets values.",
    you: "Keep secrets out of ticket text, release notes and prompts. Masking catches common secret formats, not every secret.",
    selfHosted: "You manage TLS certificates and disk encryption, and keep the encryption key secret.",
    controls: ["INF-01", "INF-02", "INF-03", "PRD-08"],
  },
  {
    id: "backups", area: "Backups and restore",
    v19: "Keeps point-in-time restore history and scheduled snapshots of the database. A full restore has not been tested yet.",
    you: "Download the full workspace export if you want your own copy.",
    selfHosted: "You back up the database and test that you can restore it.",
    controls: ["INF-05", "INF-06", "DAT-04"],
  },
  {
    id: "identity", area: "Sign-in and identity",
    v19: "Offers company sign-in (OIDC and SAML) with proven email domains, two-step sign-in and SCIM deprovisioning.",
    you: "Set up company sign-in, require two-step sign-in, and remove people who leave in your directory.",
    selfHosted: "Same as hosted.",
    controls: ["PRD-01", "PRD-02", "PRD-03"],
  },
  {
    id: "access", area: "Roles and access",
    v19: "Checks every request against the person's workspace and role, and produces a user access review with a keep, revoke or investigate suggestion.",
    you: "Assign roles, keep owners and admins few, and run the access review on your own schedule.",
    selfHosted: "Same as hosted, plus access to the server itself.",
    controls: ["PRD-04"],
  },
  {
    id: "keys", area: "API keys and connections",
    v19: "Issues scoped API keys that expire within 90 days and encrypts connection credentials before storing them.",
    you: "Give each connection only the permissions it needs, rotate keys, and remove connections you no longer use.",
    selfHosted: "Same as hosted.",
    controls: ["PRD-05", "INF-03"],
  },
  {
    id: "change-governance", area: "Change governance",
    v19: "Enforces your approval, check and emergency rules on every change it governs, and requires a second admin for policy changes.",
    you: "Decide the rules, send production changes through V19, and deliver cloud audit logs so changes made around V19 are caught.",
    selfHosted: "Same as hosted.",
    controls: ["PRD-07"],
  },
  {
    id: "audit", area: "Audit evidence",
    v19: "Records user and admin actions with actor, action, time and outcome, with CSV, NDJSON and API export.",
    you: "Export to your SIEM, keep records for as long as your rules require, and review them.",
    selfHosted: "Same as hosted; the records live in your database.",
    controls: ["PRD-06"],
  },
  {
    id: "ai", area: "AI use",
    v19: "Sends prompts only to the AI provider your workspace allows and does not use customer data to train models.",
    you: "Choose the allowed providers or turn workspace AI off, and keep regulated data such as PHI or cardholder data out of prompts.",
    selfHosted: "Same as hosted.",
    controls: ["PRD-09"],
  },
  {
    id: "incidents", area: "Incidents",
    v19: "Runs the public status page, follows a written incident plan and notifies you within 72 hours of a confirmed incident affecting your data. The plan has not been tested in a tabletop exercise yet.",
    you: "Subscribe to status updates, keep your security contact current and report anything suspicious to us.",
    selfHosted: "You detect and respond to incidents on your server. We still fix and disclose issues in V19 itself.",
    controls: ["ENG-06", "ENG-07", "DAT-03"],
  },
  {
    id: "patching", area: "Vulnerabilities and updates",
    v19: "Patches the hosted service (critical issues within 7 days, high within 30) and ships signed desktop releases.",
    you: "Keep the desktop app up to date.",
    selfHosted: "You also apply V19 server updates when they are released.",
    controls: ["ENG-04", "ENG-03"],
  },
  {
    id: "deletion", area: "Data export and deletion",
    v19: "Lets owners export everything at any time and deletes data within 30 days of a request after the agreement ends. Retention periods cannot be set yet.",
    you: "Export before you leave and ask for deletion.",
    selfHosted: "You delete the data on your server.",
    controls: ["DAT-04", "DAT-05"],
  },
];

export function rowControls(row: ResponsibilityRow): { id: string; title: string; status: ControlStatus; statusLabel: string }[] {
  return row.controls.map((id) => {
    const c = TRUST_CONTROLS.find((x) => x.id === id);
    if (!c) throw new Error(`Unknown control ${id} in shared responsibility row ${row.id}`);
    return { id: c.id, title: c.title, status: c.status, statusLabel: controlStatusLabel(c.status) };
  });
}

function csvCell(value: string): string {
  // A leading = + - @ would run as a formula in a spreadsheet, so it gets an apostrophe.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function sharedResponsibilityCsv(): string {
  const header = ["Area", "V19 does", "You do", "If you self-host (preview)", "Controls"];
  const rows = SHARED_RESPONSIBILITY.map((r) =>
    [r.area, r.v19, r.you, r.selfHosted, rowControls(r).map((c) => `${c.id} ${c.statusLabel}`).join("; ")].map(csvCell).join(","),
  );
  return [header.map(csvCell).join(","), ...rows].join("\r\n") + "\r\n";
}
