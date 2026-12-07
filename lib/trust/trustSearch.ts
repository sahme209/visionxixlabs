/**
 * One search box over every answer the Trust Center already publishes: the security
 * questionnaire, the control library, the document library, subprocessors, policies, the
 * vendor profile and the change-safety framework pages. It only re-finds published text; it never writes a new answer, so a search
 * result can never say more than the page itself.
 */
import { SECURITY_QUESTIONNAIRE } from "./securityQuestionnaire";
import { TRUST_CONTROLS, controlStatusLabel } from "./controlLibrary";
import { TRUST_DOCUMENTS, documentAccessLabel } from "./documentLibrary";
import { SECURITY_POLICIES, SUBPROCESSORS } from "./trustCenter";
import { VENDOR_PROFILE, vendorStatusText } from "./vendorProfile";
import { REGULATION_PAGES } from "@/lib/marketing/regulationPages";

export type TrustSearchKind = "answer" | "control" | "document" | "subprocessor" | "policy" | "vendor" | "framework";

export interface TrustSearchEntry {
  readonly id: string;
  readonly kind: TrustSearchKind;
  readonly title: string;
  /** Short verdict shown beside the title, such as "Yes", "In place" or "Download". */
  readonly verdict: string;
  readonly body: string;
  readonly href: string;
}

const KIND_LABEL: Record<TrustSearchKind, string> = {
  answer: "Questionnaire answer",
  control: "Security control",
  document: "Document",
  subprocessor: "Subprocessor",
  policy: "Policy",
  vendor: "Vendor profile",
  framework: "Framework mapping",
};

export function trustSearchKindLabel(kind: TrustSearchKind): string {
  return KIND_LABEL[kind];
}

export const TRUST_SEARCH_INDEX: ReadonlyArray<TrustSearchEntry> = [
  ...SECURITY_QUESTIONNAIRE.map((q) => ({ id: q.id, kind: "answer" as const, title: q.question, verdict: q.answer, body: q.detail, href: q.reference })),
  ...TRUST_CONTROLS.map((c) => ({ id: c.id, kind: "control" as const, title: c.title, verdict: controlStatusLabel(c.status), body: c.detail, href: c.evidence })),
  ...TRUST_DOCUMENTS.map((d) => ({ id: `doc-${d.id}`, kind: "document" as const, title: d.title, verdict: documentAccessLabel(d.access), body: d.detail, href: d.access === "download" && d.href ? d.href : "/trust#documents" })),
  ...SUBPROCESSORS.map((s) => ({ id: `sub-${s.name}`, kind: "subprocessor" as const, title: s.name, verdict: s.location, body: `${s.purpose}. Data: ${s.data}. Location: ${s.location}.`, href: "/trust#subprocessors" })),
  ...SECURITY_POLICIES.map((p) => ({ id: p.id, kind: "policy" as const, title: `${p.id} ${p.title}`, verdict: "Adopted", body: p.summary, href: `/trust/policies/${p.slug}` })),
  ...VENDOR_PROFILE.map((v) => ({ id: `vendor-${v.label}`, kind: "vendor" as const, title: v.label, verdict: vendorStatusText(v.status), body: v.detail, href: v.href ?? "/trust#vendor-onboarding" })),
  ...REGULATION_PAGES.map((p) => ({
    id: `framework-${p.slug}`,
    kind: "framework" as const,
    title: `${p.short} change management evidence`,
    verdict: "Our mapping",
    body: `How V19's seven change controls map to ${p.short} for your own audit, with a printable brief and a readiness self-check whose answers stay in your browser. This is our mapping for your auditor to confirm; Vision XIX Labs holds no certification or authorization for it.`,
    href: `/change-safety/${p.slug}`,
  })),
];

/** Words people type that the published text spells differently. Applied to the query only. */
const SYNONYMS: Record<string, ReadonlyArray<string>> = {
  sso: ["sign-on", "saml", "oidc"],
  aws: ["amazon"],
  amazon: ["aws"],
  cloud: ["hosted", "hosting"],
  mfa: ["multi-factor", "two-factor", "authenticator"],
  "2fa": ["two-factor", "multi-factor"],
  pentest: ["penetration"],
  encryption: ["encrypted", "aes", "tls"],
  encrypt: ["encrypted", "encryption"],
  gdpr: ["dpa", "processing", "contractual"],
  vendors: ["subprocessor", "subprocessors"],
  subprocessors: ["subprocessor"],
  backup: ["backups", "restore"],
  backups: ["backup", "restore"],
  audit: ["audit", "audited"],
  logs: ["log", "audit"],
  vpat: ["accessibility", "wcag"],
  iso: ["27001"],
  insurance: ["insurance", "certificate"],
  w9: ["w-9"],
  scim: ["provisioning"],
  location: ["united", "states", "region"],
  residency: ["location", "region", "united"],
  ai: ["model", "prompt"],
  availability: ["uptime", "status"],
  uptime: ["availability", "status"],
  outage: ["incident", "status", "uptime"],
  outages: ["incident", "incidents", "status", "uptime"],
  downtime: ["uptime", "incident", "status"],
  sla: ["uptime", "response-time"],
  notify: ["notice", "notification"],
  rto: ["recovery", "restore", "backup"],
  rpo: ["recovery", "restore", "backup"],
  baa: ["hipaa", "phi", "health"],
  hipaa: ["phi", "health"],
  owasp: ["penetration", "scan", "reviewed"],
  secrets: ["secret", "redaction", "encryption", "keys"],
  retain: ["retention", "deleted", "kept"],
  retention: ["retain", "deleted", "kept"],
  cancel: ["export", "delete", "closing", "leave"],
  vulnerabilities: ["vulnerability", "scan", "penetration", "dependencies"],
  breach: ["incident", "notify", "notice"],
  compliant: ["compliance", "certification", "self-assessment"],
};

const STOP = new Set(["a", "an", "and", "are", "can", "do", "does", "for", "have", "how", "i", "in", "is", "it", "of", "on", "or", "our", "the", "to", "use", "uses", "using", "we", "what", "where", "which", "who", "with", "you", "your"]);

function tokens(text: string): string[] {
  return text.toLowerCase().replace(/[^a-z0-9.\- ]+/g, " ").split(/\s+/).map((t) => t.replace(/^[.\-]+|[.\-]+$/g, "")).filter((t) => t.length > 1 && !STOP.has(t));
}

function stem(word: string): string {
  if (word.length > 5 && word.endsWith("ing")) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith("ed")) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

/** True when some word of the text starts with the query word, so "ai" never matches "train". */
function hasWord(words: ReadonlyArray<string>, word: string): boolean {
  return words.some((w) => w.startsWith(word));
}

const indexWords = new WeakMap<TrustSearchEntry, { title: string[]; body: string[] }>();
function wordsOf(entry: TrustSearchEntry) {
  let w = indexWords.get(entry);
  if (!w) {
    w = { title: tokens(entry.title), body: tokens(`${entry.body} ${entry.id}`) };
    indexWords.set(entry, w);
  }
  return w;
}

export interface ScoredTrustResult {
  readonly entry: TrustSearchEntry;
  readonly score: number;
  /** Share of the typed words (0 to 1) that the entry matched, as typed or through a synonym. */
  readonly coverage: number;
}

/**
 * Ranks entries by how many query words start a word in the title (weighted) or body.
 * For a query of several words, a result must match at least one word as typed (not only a
 * synonym), so the list never fills with loosely related rows. Only when no row matches any word
 * as typed (for example "Are you GDPR compliant?") are synonym matches shown, so a reviewer's
 * wording never returns an empty page when the published answer exists.
 */
export function searchTrustScored(query: string, limit = 8, index: ReadonlyArray<TrustSearchEntry> = TRUST_SEARCH_INDEX): ScoredTrustResult[] {
  const typed = tokens(query.slice(0, 300));
  if (typed.length === 0) return [];
  const groups = typed.map((t) => ({ own: [...new Set([t, stem(t)])], extra: (SYNONYMS[t] ?? []).flatMap((x) => tokens(x)) }));
  const strict = rank(groups, limit, index, true);
  return strict.length > 0 ? strict : rank(groups, limit, index, false);
}

function rank(groups: ReadonlyArray<{ own: string[]; extra: string[] }>, limit: number, index: ReadonlyArray<TrustSearchEntry>, requireTyped: boolean): ScoredTrustResult[] {
  const scored: Array<{ entry: TrustSearchEntry; score: number; coverage: number; order: number }> = [];
  index.forEach((entry, order) => {
    const { title, body } = wordsOf(entry);
    const hit = (word: string) => (hasWord(title, word) ? 3 : hasWord(body, word) ? 1 : 0);
    let score = 0;
    let matchedWords = 0;
    let typedHit = false;
    for (const group of groups) {
      const own = Math.max(0, ...group.own.map(hit));
      const extra = Math.max(0, ...group.extra.map(hit)) * 0.6;
      if (own > 0) typedHit = true;
      const best = Math.max(own, extra);
      if (best > 0) matchedWords += 1;
      score += best;
    }
    if (score === 0 || (requireTyped && !typedHit && groups.length > 1)) return;
    // Rows that match every typed word come first; answers outrank other kinds on ties.
    score += matchedWords === groups.length ? 5 : 0;
    score += entry.kind === "answer" ? 0.5 : 0;
    scored.push({ entry, score, coverage: matchedWords / groups.length, order });
  });
  return scored
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map(({ entry, score, coverage }) => ({ entry, score, coverage }));
}

export function searchTrust(query: string, limit = 8, index: ReadonlyArray<TrustSearchEntry> = TRUST_SEARCH_INDEX): TrustSearchEntry[] {
  return searchTrustScored(query.slice(0, 200), limit, index).map((r) => r.entry);
}

/** Common questions, offered as one-click searches. */
export const TRUST_SEARCH_SUGGESTIONS: ReadonlyArray<string> = ["SOC 2", "SSO", "Encryption", "Penetration test", "Backups", "Data location", "AI training", "DPA"];
