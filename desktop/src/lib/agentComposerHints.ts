// Small pure rules for the Agent composer and its workspace context, kept here so they can be tested without rendering the whole view.

export type AgentOperationMode = "build" | "plan" | "inspect" | "engineer" | "deepops";

/** The composer's grey hint text: one plain sentence for what this mode does with a message. */
export function agentComposerPlaceholder(input: { pendingProposal: boolean; mode: AgentOperationMode | string; codeComposer: boolean }): string {
  if (input.pendingProposal) return "Approve or reject the proposed action above to continue…";
  switch (input.mode) {
    case "build": return "Ask anything, or describe what to build…";
    case "plan": return "Describe what you want, and V19 will plan it first…";
    case "inspect": return "Ask, research or plan in this workspace…";
    case "engineer": return input.codeComposer ? "Describe the change you want in this file…" : "Build, research or plan with your Agent…";
    default: return "Describe the operational change you want proposed…";
  }
}

export type RepositoryChoice = { fullName: string };

/**
 * Repositories matching the search box. A native select stays closed while typing, so the box also
 * says how many match and Enter picks the first one; the current selection is kept in the list even
 * when it does not match, so a search never silently changes the scope.
 */
export function matchRepositories<T extends RepositoryChoice>(options: readonly T[], search: string, selected: string): { shown: T[]; matches: T[]; hint: string | null } {
  const query = search.trim().toLowerCase();
  if (!query) return { shown: [...options], matches: [...options], hint: null };
  const matches = options.filter(option => option.fullName.toLowerCase().includes(query));
  const shown = options.filter(option => option.fullName === selected || option.fullName.toLowerCase().includes(query));
  const hint = matches.length === 0
    ? "No matching connected repositories. Your selection is kept."
    : matches.length === 1
      ? matches[0].fullName === selected ? "Only your selected repository matches." : `1 match: ${matches[0].fullName}. Press Enter to choose it.`
      : `${matches.length} matches. Press Enter for ${matches[0].fullName}, or pick one below.`;
  return { shown, matches, hint };
}
