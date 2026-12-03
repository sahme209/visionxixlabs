/**
 * "Who is this workspace for?" — asked once, at sign-up on the web or on first run in the desktop app.
 * A company workspace takes the company's name; a personal one keeps the label "Personal workspace".
 * Pure and client-safe: the sign-up form, the sign-up API, the OAuth sign-in callback and the
 * desktop Home card all use these same rules.
 */
export type WorkspaceUse = "company" | "personal";

export const PERSONAL_WORKSPACE_NAME = "Personal workspace";
export const WORKSPACE_NAME_MIN = 2;
export const WORKSPACE_NAME_MAX = 80;
/** Carries the choice across an OAuth sign-up redirect. Short-lived; read once on sign-in. */
export const SIGNUP_WORKSPACE_COOKIE = "v19_signup_workspace";

/** Trimmed, single-spaced, 2–80 characters, no control characters; null when invalid. */
export function normalizeWorkspaceName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.replace(/\s+/g, " ").trim();
  if (name.length < WORKSPACE_NAME_MIN || name.length > WORKSPACE_NAME_MAX) return null;
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

export type WorkspaceUseResult = { ok: true; use: WorkspaceUse; name: string } | { ok: false; error: string };

/** The workspace name a sign-up choice produces, or the reason it can't be used. */
export function workspaceNameForUse(use: unknown, companyName: unknown): WorkspaceUseResult {
  if (use === "personal") return { ok: true, use, name: PERSONAL_WORKSPACE_NAME };
  if (use !== "company") return { ok: false, error: "Choose whether this account is for a company or for personal use." };
  const name = normalizeWorkspaceName(companyName);
  if (!name) return { ok: false, error: `Enter your company name (${WORKSPACE_NAME_MIN} to ${WORKSPACE_NAME_MAX} characters).` };
  return { ok: true, use, name };
}

export function encodeSignupWorkspaceCookie(use: WorkspaceUse, companyName: string): string {
  return encodeURIComponent(JSON.stringify(use === "company" ? { use, name: companyName } : { use }));
}

export function decodeSignupWorkspaceCookie(raw: string | undefined | null): WorkspaceUseResult | null {
  if (!raw || raw.length > 512) return null;
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as { use?: unknown; name?: unknown };
    const result = workspaceNameForUse(parsed?.use, parsed?.name);
    return result.ok ? result : null;
  } catch {
    return null;
  }
}
