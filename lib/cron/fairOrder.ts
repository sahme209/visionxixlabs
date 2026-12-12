/**
 * Fair order for scheduled sweeps that stop at a time budget.
 *
 * A sweep that walks workspaces in the database's order and stops at a
 * deadline always leaves out the same tail. Shuffling the list each run
 * spreads the misses, so every workspace is reached over a few runs.
 */
export function shuffleInPlace<T>(items: T[], random: () => number = Math.random): T[] {
  for (let i = items.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}
