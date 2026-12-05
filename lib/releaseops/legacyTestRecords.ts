/**
 * Release records written by the Axiom-era internal acceptance runs (e.g. "Axiom live release
 * acceptance — synthetic …") are test data, not a customer's work. Lists hide them; an exact
 * saved-release lookup still opens one so an old link never dead-ends.
 */
export function isLegacyTestReleaseTitle(title: string): boolean {
  return /^\s*axiom\b/i.test(title) && /\b(synthetic|acceptance)\b/i.test(title);
}
