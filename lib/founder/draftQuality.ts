/**
 * How good V19 AI's hand-off drafts are (pure). When V19 Support passes a conversation to the
 * founder, V19 AI drafts the reply and the founder reviews it before it is sent. Every send is a
 * labelled example: the draft is the model's answer, the sent text is the reviewed answer.
 *
 * This kernel measures the edit between the two (a word-level diff, longest common subsequence),
 * sorts each send into "sent as drafted", "light edit", "heavy edit" or "rewritten", summarises
 * drafts, refusals and sends over time, and turns stored pairs into redacted training examples for
 * the next V19 AI fine-tune. No I/O.
 */

import { minimizeForModel } from "@/lib/ai/contextRedaction";

const MAX_WORDS = 800;

/** Words, with punctuation kept on the word so "Thanks," and "Thanks." differ but spacing does not. */
export function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean).slice(0, MAX_WORDS);
}

export type DiffPart = { op: "same" | "removed" | "added"; text: string };

/** Word-level diff of draft → sent (longest common subsequence, compared without case). */
export function wordDiff(draft: string, sent: string): DiffPart[] {
  const a = words(draft), b = words(sent);
  const n = a.length, m = b.length;
  const key = (w: string) => w.toLowerCase();
  // lcs[i][j] = length of the LCS of a[i..] and b[j..], in one flat array.
  const w = m + 1;
  const lcs = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i * w + j] = key(a[i]) === key(b[j]) ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const out: DiffPart[] = [];
  const push = (op: DiffPart["op"], t: string) => {
    const last = out.at(-1);
    if (last && last.op === op) last.text += ` ${t}`;
    else out.push({ op, text: t });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (key(a[i]) === key(b[j])) { push("same", b[j]); i++; j++; }
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) push("removed", a[i++]);
    else push("added", b[j++]);
  }
  while (i < n) push("removed", a[i++]);
  while (j < m) push("added", b[j++]);
  return out;
}

export type EditBucket = "as_drafted" | "light" | "heavy" | "rewritten";

export interface EditStats {
  draftWords: number;
  sentWords: number;
  kept: number;
  removed: number;
  added: number;
  /** Share of words changed: (removed + added) / (draft words + sent words), 0 to 1, three decimals. */
  editRatio: number;
  bucket: EditBucket;
}

export const BUCKET_LABEL: Record<EditBucket, string> = {
  as_drafted: "Sent as drafted",
  light: "Light edit",
  heavy: "Heavy edit",
  rewritten: "Rewritten",
};

export function bucketFor(editRatio: number): EditBucket {
  if (editRatio === 0) return "as_drafted";
  if (editRatio <= 0.15) return "light";
  if (editRatio <= 0.5) return "heavy";
  return "rewritten";
}

export function editStats(draft: string, sent: string): EditStats {
  const parts = wordDiff(draft, sent);
  let kept = 0, removed = 0, added = 0;
  for (const p of parts) {
    const c = words(p.text).length;
    if (p.op === "same") kept += c; else if (p.op === "removed") removed += c; else added += c;
  }
  const draftWords = kept + removed, sentWords = kept + added;
  const total = draftWords + sentWords;
  const editRatio = total === 0 ? 0 : Math.round(((removed + added) / total) * 1000) / 1000;
  return { draftWords, sentWords, kept, removed, added, editRatio, bucket: bucketFor(editRatio) };
}

/* ---------- Summary over audit records ---------- */

export type RefusalReason = "empty" | "too_long" | "forbidden_claim" | "unknown_link";
const REFUSALS: readonly RefusalReason[] = ["empty", "too_long", "forbidden_claim", "unknown_link"];

/** One audit record, already read: drafts (accepted or refused) and sends. */
export type QualityEvent =
  | { kind: "drafted"; at: string; accepted: boolean; reason: RefusalReason | null }
  | { kind: "sent"; at: string; leadId: string | null; stats: EditStats | null };

/** Reads one AuditLog row into an event; anything unrecognised is skipped, never guessed. */
export function readQualityEvent(row: { action: string; createdAt: string; leadId: string | null; metadata: unknown }): QualityEvent | null {
  const m = row.metadata && typeof row.metadata === "object" ? (row.metadata as Record<string, unknown>) : {};
  if (row.action === "support_handoff_drafted") {
    const reason = REFUSALS.includes(m.reason as RefusalReason) ? (m.reason as RefusalReason) : null;
    return { kind: "drafted", at: row.createdAt, accepted: m.accepted === true, reason: m.accepted === true ? null : reason };
  }
  if (row.action === "support_handoff_reply_sent") {
    const e = m.edit && typeof m.edit === "object" ? (m.edit as Record<string, unknown>) : null;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
    const ratio = e ? num(e.editRatio) : null;
    const stats: EditStats | null = e && ratio !== null && ratio <= 1 ? {
      draftWords: num(e.draftWords) ?? 0, sentWords: num(e.sentWords) ?? 0, kept: num(e.kept) ?? 0,
      removed: num(e.removed) ?? 0, added: num(e.added) ?? 0, editRatio: ratio, bucket: bucketFor(ratio),
    } : null;
    return { kind: "sent", at: row.createdAt, leadId: row.leadId, stats };
  }
  return null;
}

export interface WeekPoint { weekStart: string; sent: number; medianEditRatio: number | null }

export interface DraftQuality {
  drafts: number;
  accepted: number;
  refused: Record<RefusalReason, number>;
  sent: number;
  /** Sends where the draft was on record, so the edit could be measured. */
  measured: number;
  buckets: Record<EditBucket, number>;
  medianEditRatio: number | null;
  /** Share of measured sends that went out as drafted or with a light edit, 0–100. */
  usablePct: number | null;
  weeks: WeekPoint[];
  headline: string;
}

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), mid = s.length >> 1;
  return Math.round((s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2) * 1000) / 1000;
};

/** Monday 00:00 UTC of the week holding `t`. */
function weekStart(t: number): string {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

/** Summary of the last `weeks` weeks (default 12). */
export function draftQuality(events: readonly QualityEvent[], now: Date, weeks = 12): DraftQuality {
  const refused: Record<RefusalReason, number> = { empty: 0, too_long: 0, forbidden_claim: 0, unknown_link: 0 };
  const buckets: Record<EditBucket, number> = { as_drafted: 0, light: 0, heavy: 0, rewritten: 0 };
  const firstWeek = new Date(`${weekStart(now.getTime())}T00:00:00Z`).getTime() - (weeks - 1) * 7 * 86_400_000;
  const byWeek = new Map<string, { sent: number; ratios: number[] }>();
  for (let k = 0; k < weeks; k++) byWeek.set(new Date(firstWeek + k * 7 * 86_400_000).toISOString().slice(0, 10), { sent: 0, ratios: [] });
  let drafts = 0, accepted = 0, sent = 0;
  const ratios: number[] = [];
  for (const e of events) {
    const t = Date.parse(e.at);
    if (!Number.isFinite(t) || t < firstWeek || t > now.getTime()) continue;
    if (e.kind === "drafted") {
      drafts++;
      if (e.accepted) accepted++; else if (e.reason) refused[e.reason]++;
      continue;
    }
    sent++;
    const w = byWeek.get(weekStart(t));
    if (w) w.sent++;
    if (e.stats) {
      buckets[e.stats.bucket]++;
      ratios.push(e.stats.editRatio);
      w?.ratios.push(e.stats.editRatio);
    }
  }
  const measured = ratios.length;
  const usablePct = measured ? Math.round(((buckets.as_drafted + buckets.light) / measured) * 100) : null;
  const medianEditRatio = median(ratios);
  return {
    drafts, accepted, refused, sent, measured, buckets, medianEditRatio, usablePct,
    weeks: [...byWeek].map(([weekStart, w]) => ({ weekStart, sent: w.sent, medianEditRatio: median(w.ratios) })),
    headline: headlineFor({ drafts, accepted, measured, usablePct, medianEditRatio }),
  };
}

function headlineFor(q: { drafts: number; accepted: number; measured: number; usablePct: number | null; medianEditRatio: number | null }): string {
  if (q.drafts === 0 && q.measured === 0) return "V19 AI has not drafted a reply to a passed-on conversation yet.";
  if (q.measured === 0) return `V19 AI drafted ${q.drafts} repl${q.drafts === 1 ? "y" : "ies"} and ${q.accepted} passed V19 Support's checks. None has been sent yet, so there is no edit to measure.`;
  const pct = Math.round((q.medianEditRatio ?? 0) * 100);
  return `${q.usablePct}% of the ${q.measured} repl${q.measured === 1 ? "y" : "ies"} you sent went out as drafted or with a light edit. You changed ${pct}% of the words in a typical draft.`;
}

/* ---------- Training pairs ---------- */

/**
 * Removes what a training file must never carry: first V19's own model minimization (credentials,
 * card numbers, IBANs, SSNs, medical and member ids), then email addresses, tokens in links and long
 * numbers. It lowers risk; it is not a guarantee.
 */
export function redactForTraining(text: string): string {
  return minimizeForModel(text).text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\b(sk|pk|rk|ghp|gho|ghs|xox[abp]|AKIA)[-_A-Za-z0-9]{10,}\b/g, "[secret]")
    .replace(/([?&](token|key|code|sig|signature|secret|password)=)[^\s&]+/gi, "$1[redacted]")
    .replace(/\+?\d[\d\s().-]{7,}\d/g, "[number]");
}

/** A stored pair as kept on the conversation: the prompt V19 AI saw, its draft and what was sent. */
export interface StoredPair { draftedAt: string; sentAt: string; system: string; user: string; draft: string; sent: string; editRatio: number }

/** Reads stored pairs from a conversation's support payload; malformed entries are skipped. */
export function readStoredPairs(support: unknown): StoredPair[] {
  const list = support && typeof support === "object" ? (support as Record<string, unknown>).handOffPairs : null;
  if (!Array.isArray(list)) return [];
  return list.flatMap((p) => {
    if (!p || typeof p !== "object") return [];
    const r = p as Record<string, unknown>;
    const s = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : null);
    const ratio = typeof r.editRatio === "number" && r.editRatio >= 0 && r.editRatio <= 1 ? r.editRatio : null;
    const [draftedAt, sentAt, system, user, draft, sent] = ["draftedAt", "sentAt", "system", "user", "draft", "sent"].map(s);
    if (!draftedAt || !sentAt || !system || !user || !draft || !sent || ratio === null) return [];
    return [{ draftedAt, sentAt, system, user, draft, sent, editRatio: ratio }];
  });
}

/**
 * One JSONL line per pair in chat fine-tune format: the prompt V19 AI saw, and the reviewed reply as
 * the answer to learn. The original draft and edit size ride along in `meta` so preference training
 * (draft rejected, sent chosen) can use the same file. Every text field is redacted.
 */
export function trainingJsonl(pairs: readonly StoredPair[]): string {
  return pairs
    .slice()
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt))
    .map((p) => JSON.stringify({
      messages: [
        { role: "system", content: redactForTraining(p.system) },
        { role: "user", content: redactForTraining(p.user) },
        { role: "assistant", content: redactForTraining(p.sent) },
      ],
      meta: { source: "v19_support_handoff", sentAt: p.sentAt, editRatio: p.editRatio, bucket: bucketFor(p.editRatio), rejected: p.editRatio > 0 ? redactForTraining(p.draft) : null },
    }))
    .join("\n") + (pairs.length ? "\n" : "");
}
