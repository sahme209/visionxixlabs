/**
 * The repository the Runs views (desktop and cockpit) remember. Only an explicit pick is
 * remembered; the server still prefers a repository with a run in flight, so a live run is never
 * hidden behind an old choice. Client-safe: no server imports.
 */
/** Why the Runs views opened on a repository (chosen by contextRepository.ts on the server). */
export type RepositoryChoiceReason = "requested" | "only" | "running" | "preferred" | "recent" | "newest";

const KEY = "v19.runs.repository";

export function rememberedRepository(): string | null {
  try { return typeof localStorage === "undefined" ? null : localStorage.getItem(KEY); } catch { return null; }
}

export function rememberRepository(fullName: string): void {
  try { if (typeof localStorage !== "undefined") localStorage.setItem(KEY, fullName); } catch { /* storage unavailable: nothing to remember */ }
}

/** One short line on why this repository is open, or null when it needs no explaining. */
export function repositoryChoiceNote(reason: RepositoryChoiceReason | null | undefined): string | null {
  switch (reason) {
    case "running": return "Opened here because it has a run in progress.";
    case "preferred": return "The repository you last picked.";
    case "recent": return "Opened here because it ran most recently.";
    default: return null;
  }
}
