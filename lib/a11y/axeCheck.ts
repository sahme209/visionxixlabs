/**
 * Runs axe-core against a rendered DOM subtree with the WCAG 2.0/2.1/2.2
 * Level A and AA rule sets. jsdom has no layout engine, so color-contrast is
 * checked separately from the design tokens (see contrastTokens.test.ts).
 */
import axe from "axe-core";

export const WCAG_AA_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"] as const;

export async function axeViolations(root: Element | Document = document): Promise<string[]> {
  const result = await axe.run(root as Element, {
    runOnly: { type: "tag", values: [...WCAG_AA_TAGS] },
    rules: { "color-contrast": { enabled: false } },
    resultTypes: ["violations"],
  });
  return result.violations.map(v => `${v.id} (${v.impact}): ${v.help} → ${v.nodes.map(n => n.target.join(" ")).join(", ")}`);
}
