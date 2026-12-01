/**
 * Deployment tags and notes (pure). A team labels deployments ("release:2.4", "hotfix", "customer:acme")
 * so it can find them later, and adds notes to what happened after a deployment ("error rate rose at
 * 14:02", "verified by QA", a link to the incident). Notes are append-only: what was written stays, so the
 * record of a deployment can't be quietly rewritten. Text that looks like a credential is refused.
 */
import { credentialShape } from "./deploymentOutputs";

export const MAX_TAGS = 20;
export const MAX_NOTES = 100;
export const MAX_NOTE_TEXT = 2000;
export const NOTE_KINDS = ["note", "incident", "verification", "rollback_reason"] as const;
export type NoteKind = (typeof NOTE_KINDS)[number];

const TAG = /^[a-z0-9][a-z0-9_.:/-]{0,63}$/;

export interface DeploymentNote { id: string; kind: NoteKind; text: string; url: string | null; at: string; apiKeyId: string | null; userId: string | null }

export type AnnotationResult<T> = { ok: true; value: T } | { ok: false; error: "annotation_invalid"; detail: string };
const bad = (detail: string): { ok: false; error: "annotation_invalid"; detail: string } => ({ ok: false, error: "annotation_invalid", detail });

/** Tags are lower-cased and de-duplicated; invalid ones are refused, not dropped. */
export function normalizeTags(input: unknown): AnnotationResult<string[]> {
  if (!Array.isArray(input)) return bad("tags is a list of strings");
  const out: string[] = [];
  for (const raw of input) {
    if (typeof raw !== "string") return bad("tags are strings");
    const tag = raw.trim().toLowerCase();
    if (!TAG.test(tag)) return bad(`${tag.slice(0, 64)}: tags are 1–64 characters of a-z 0-9 _ . : / - and start with a letter or digit`);
    if (!out.includes(tag)) out.push(tag);
  }
  return { ok: true, value: out };
}

export function readTags(stored: unknown): string[] {
  return Array.isArray(stored) ? stored.filter((t): t is string => typeof t === "string" && TAG.test(t)) : [];
}

export function readNotes(stored: unknown): DeploymentNote[] {
  if (!Array.isArray(stored)) return [];
  return stored.filter((n): n is DeploymentNote =>
    typeof n === "object" && n !== null
    && typeof (n as DeploymentNote).id === "string" && typeof (n as DeploymentNote).text === "string"
    && typeof (n as DeploymentNote).at === "string" && (NOTE_KINDS as readonly string[]).includes((n as DeploymentNote).kind));
}

/** Validates one note's input. The URL must be https, without credentials. */
export function validateNote(input: unknown): AnnotationResult<{ kind: NoteKind; text: string; url: string | null }> {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return bad("note is an object { text, kind?, url? }");
  const { text, kind, url } = input as { text?: unknown; kind?: unknown; url?: unknown };
  if (typeof text !== "string" || text.trim().length === 0) return bad("note.text is required");
  const trimmed = text.trim();
  if (trimmed.length > MAX_NOTE_TEXT) return bad(`note.text is at most ${MAX_NOTE_TEXT} characters`);
  const k = kind === undefined ? "note" : kind;
  if (typeof k !== "string" || !(NOTE_KINDS as readonly string[]).includes(k)) return bad(`note.kind is one of ${NOTE_KINDS.join(", ")}`);
  let link: string | null = null;
  if (url !== undefined && url !== null) {
    if (typeof url !== "string" || url.length > 2000) return bad("note.url is an https link");
    let parsed: URL;
    try { parsed = new URL(url); } catch { return bad("note.url is an https link"); }
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return bad("note.url is an https link without a user name or password");
    link = parsed.toString();
  }
  const secret = credentialShape(trimmed) ?? (link ? credentialShape(link) : null);
  if (secret) return bad(`note looks like it contains a ${secret}. Keep credentials in your secret manager.`);
  return { ok: true, value: { kind: k as NoteKind, text: trimmed, url: link } };
}

export interface AnnotationChange { addTags: string[]; removeTags: string[]; note: { kind: NoteKind; text: string; url: string | null } | null }

/** Parses a POST body: at least one of addTags, removeTags or note. */
export function parseAnnotationChange(body: unknown): AnnotationResult<AnnotationChange> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return bad("send { addTags?, removeTags?, note? }");
  const b = body as Record<string, unknown>;
  const extra = Object.keys(b).filter((k) => !["addTags", "removeTags", "note"].includes(k));
  if (extra.length) return bad(`unknown field ${extra[0]}`);
  const add = b.addTags === undefined ? { ok: true as const, value: [] } : normalizeTags(b.addTags);
  if (!add.ok) return add;
  const remove = b.removeTags === undefined ? { ok: true as const, value: [] } : normalizeTags(b.removeTags);
  if (!remove.ok) return remove;
  const note = b.note === undefined ? null : validateNote(b.note);
  if (note && !note.ok) return note;
  if (add.value.length === 0 && remove.value.length === 0 && !note) return bad("send at least one of addTags, removeTags or note");
  return { ok: true, value: { addTags: add.value, removeTags: remove.value, note: note ? note.value : null } };
}

/** Applies a change to what is stored. Removing a tag that isn't there is fine; notes only append. */
export function applyAnnotationChange(
  stored: { tags: unknown; annotations: unknown },
  change: AnnotationChange,
  meta: { id: string; at: Date; apiKeyId: string | null; userId: string | null },
): AnnotationResult<{ tags: string[]; notes: DeploymentNote[] }> {
  const tags = readTags(stored.tags).filter((t) => !change.removeTags.includes(t));
  for (const t of change.addTags) if (!tags.includes(t)) tags.push(t);
  if (tags.length > MAX_TAGS) return bad(`a deployment holds at most ${MAX_TAGS} tags`);
  const notes = readNotes(stored.annotations);
  if (change.note) {
    if (notes.length >= MAX_NOTES) return bad(`a deployment holds at most ${MAX_NOTES} notes`);
    notes.push({ id: meta.id, ...change.note, at: meta.at.toISOString(), apiKeyId: meta.apiKeyId, userId: meta.userId });
  }
  return { ok: true, value: { tags, notes } };
}
