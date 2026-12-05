import { isSensitiveRepositoryEvidencePath } from "../../../lib/axiom/agentRuntime/repositoryEvidencePolicy";

/**
 * Files a person attaches to an Agent request. Text only: the file's contents are
 * placed into the draft (where the person can see and edit them) before sending,
 * so the same request size limit, queue and recovery rules apply. Nothing is
 * uploaded anywhere else.
 */
export const MAX_ATTACHMENT_BYTES = 48 * 1024;
/** Matches the service's current-request limit with room for the person's own text. */
export const MAX_DRAFT_BYTES = 96 * 1024;

export type AttachmentResult =
  | { ok: true; block: string }
  | { ok: false; message: string };

function fence(text: string): string {
  let longest = 2;
  for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
  return "`".repeat(longest + 1);
}

function languageFor(name: string): string {
  const extension = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return /^[a-z0-9+#-]{1,12}$/.test(extension) ? extension : "";
}

export function attachmentBlock(name: string, text: string, currentDraft = ""): AttachmentResult {
  const safeName = name.replace(/[\r\n`]/g, "").trim().slice(0, 200) || "file";
  if (isSensitiveRepositoryEvidencePath(safeName)) {
    return { ok: false, message: `${safeName} looks like a secrets or key file, so it was not attached. Never paste credentials into the Agent.` };
  }
  if (text.includes("\u0000")) return { ok: false, message: `${safeName} is not a text file. Attach source code, logs, configs or other text.` };
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > MAX_ATTACHMENT_BYTES) {
    return { ok: false, message: `${safeName} is ${Math.ceil(bytes / 1024)} KB. Attach files up to ${MAX_ATTACHMENT_BYTES / 1024} KB, or the part that matters.` };
  }
  const marker = fence(text);
  const block = `Attached file: ${safeName}\n${marker}${languageFor(safeName)}\n${text.replace(/\n$/, "")}\n${marker}`;
  const combined = currentDraft ? `${currentDraft}\n\n${block}` : block;
  if (new TextEncoder().encode(combined).byteLength > MAX_DRAFT_BYTES) {
    return { ok: false, message: `Adding ${safeName} would make this request larger than ${MAX_DRAFT_BYTES / 1024} KB. Send it in a separate message.` };
  }
  return { ok: true, block };
}
