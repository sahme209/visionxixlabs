/**
 * The whole security review in one download: every "download" document from the Trust Center
 * document library, a README that says what each file is (and what is not included), and a
 * SHA-256 manifest so a reviewer can check nothing was changed in transit or later.
 * Built from the same sources as the page and the individual downloads, so they never disagree.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { ZipArchive } from "archiver";
import { accessibilityReportCsv } from "./accessibilityReport";
import { controlCounts, controlLibraryCsv } from "./controlLibrary";
import { sharedResponsibilityCsv } from "./sharedResponsibility";
import { DOCUMENT_LIBRARY_LAST_REVIEWED, TRUST_DOCUMENTS, subprocessorStartDate } from "./documentLibrary";
import { dpaMarkdown } from "./dpaTemplate";
import { questionnaireCsv } from "./securityQuestionnaire";
import { soc2SelfAssessmentCsv } from "./soc2SelfAssessment";
import { SECURITY_POLICIES, SUBPROCESSORS, policyDownloadHeader, type SecurityPolicy } from "./trustCenter";
import { trustProfileJson } from "./trustProfile";
import { crosswalkCsv } from "@/lib/marketing/regulationCrosswalk";

export const REVIEW_PACK_FILENAME = `v19-security-review-pack-${DOCUMENT_LIBRARY_LAST_REVIEWED}.zip`;

/** One adopted policy as published, with its version header. */
export function securityPolicyText(policy: SecurityPolicy): string {
  const body = readFileSync(join(process.cwd(), "docs/security-policies", policy.file), "utf8");
  return `${policyDownloadHeader(policy)}\n${body.trimEnd()}\n`;
}

const csvCell = (v: string) => {
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function subprocessorsCsv(): string {
  const rows = SUBPROCESSORS.map((s) => [s.name, s.purpose, s.data, s.location, subprocessorStartDate(s.name) ?? "already in use"].map(csvCell).join(","));
  return ["name,purpose,data,location,in_use_from", ...rows].join("\r\n") + "\r\n";
}

function readme(files: ReadonlyArray<string>): string {
  const counts = controlCounts();
  const onRequest = TRUST_DOCUMENTS.filter((d) => d.access === "on_request").map((d) => `- ${d.title}: ${d.detail}`);
  const missing = TRUST_DOCUMENTS.filter((d) => d.access === "not_available").map((d) => `- ${d.title}: ${d.detail}`);
  return [
    "# V19 security review pack",
    "",
    `Vision XIX Labs LLC. Documents as of ${DOCUMENT_LIBRARY_LAST_REVIEWED}. The live versions are at https://visionxixlabs.com/trust.`,
    "",
    "Everything here is our own assessment. No CPA firm, certification body or penetration tester has audited V19,",
    `and nothing in this pack is a SOC 2 report or an ISO/IEC 27001 certificate. Controls: ${counts.in_place} of ${counts.total} in place, ${counts.partial} partly, ${counts.not_yet} not yet.`,
    "",
    "## Files",
    "",
    ...files.map((f) => `- ${f}`),
    "",
    "## Live status data (not in this pack, because it changes every hour)",
    "",
    "- Incident list, last 12 months: https://visionxixlabs.com/status/incidents.csv",
    "- Uptime history, last 90 days: https://visionxixlabs.com/status/history.csv",
    "",
    "## Sent on request (Security topic at https://visionxixlabs.com/contact?topic=security)",
    "",
    ...onRequest,
    "",
    "## Not available yet",
    "",
    ...missing,
    "",
    "## Checking the files",
    "",
    "MANIFEST.sha256 lists the SHA-256 of every other file. On macOS or Linux run `shasum -a 256 -c MANIFEST.sha256` in this folder.",
    "",
  ].join("\n");
}

/** File name to contents, README and manifest included. Deterministic for a given release. */
export function reviewPackFiles(): Record<string, string> {
  const docs: Record<string, string> = {
    "security-controls.csv": controlLibraryCsv(),
    "shared-responsibility.csv": sharedResponsibilityCsv(),
    "security-questionnaire.csv": questionnaireCsv(),
    "soc2-self-assessment.csv": soc2SelfAssessmentCsv(),
    "change-control-crosswalk.csv": crosswalkCsv(),
    "accessibility-report.csv": accessibilityReportCsv(),
    "subprocessors.csv": subprocessorsCsv(),
    "dpa-template.md": dpaMarkdown(),
    "trust-profile.json": trustProfileJson(),
  };
  for (const p of SECURITY_POLICIES) docs[`policies/${p.id}-${p.file}`] = securityPolicyText(p);
  const withReadme = { "README.md": readme(Object.keys(docs)), ...docs };
  const manifest = Object.entries(withReadme).map(([name, text]) => `${createHash("sha256").update(text, "utf8").digest("hex")}  ${name}`).join("\n") + "\n";
  return { ...withReadme, "MANIFEST.sha256": manifest };
}

export async function reviewPackZip(): Promise<Buffer> {
  const chunks: Buffer[] = [];
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const collector = new PassThrough();
  collector.on("data", (chunk: Buffer) => chunks.push(chunk));
  archive.pipe(collector);
  const date = new Date(`${DOCUMENT_LIBRARY_LAST_REVIEWED}T00:00:00Z`);
  for (const [name, text] of Object.entries(reviewPackFiles())) archive.append(text, { name: `v19-security-review-pack/${name}`, date });
  await new Promise<void>((resolve, reject) => {
    collector.on("finish", resolve);
    archive.on("error", reject);
    void archive.finalize();
  });
  return Buffer.concat(chunks);
}
