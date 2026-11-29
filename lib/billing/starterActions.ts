/**
 * Starter actions (owner-approved 2026-11-29). Pure policy, no IO.
 *
 * Every workspace gets 500 free AI actions once, plus 50 free actions each month, so a team
 * can try V19 before buying credits. Starter actions run only when the workspace has no
 * credit available, and they always run on one named open-weights model served by DeepInfra.
 * The billing page, plans page and docs say which model that is. An action is one model call.
 */
export const STARTER = {
  bankActions: 500,
  monthlyActions: 50,
  model: "deepseek/deepseek-v4-flash",
  modelLabel: "DeepSeek V4 Flash",
  provider: "deepinfra",
  providerLabel: "DeepInfra",
  maxOutputTokens: 4096,
} as const;

export const STARTER_LABEL = `${STARTER.modelLabel} (open weights, served by ${STARTER.providerLabel})`;

/** Count of starter actions used per YYYY-MM month. */
export type StarterUsageByMonth = ReadonlyArray<{ month: string; count: number }>;

export interface StarterBalance { monthlyRemaining: number; bankRemaining: number; total: number }

/**
 * Each month's first 50 actions come from that month's allowance; anything beyond comes
 * from the one-time bank of 500, which never refills.
 */
export function starterBalance(usage: StarterUsageByMonth, month: string): StarterBalance {
  let bankUsed = 0, thisMonth = 0;
  for (const u of usage) {
    const count = Math.max(0, Math.floor(u.count));
    bankUsed += Math.max(0, count - STARTER.monthlyActions);
    if (u.month === month) thisMonth = count;
  }
  const monthlyRemaining = Math.max(0, STARTER.monthlyActions - thisMonth);
  const bankRemaining = Math.max(0, STARTER.bankActions - bankUsed);
  return { monthlyRemaining, bankRemaining, total: monthlyRemaining + bankRemaining };
}

/** The starter lane is on only with the provider key set and not switched off. */
export function starterLaneConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return env.AXIOM_STARTER_ACTIONS_DISABLED !== "true" && typeof env.DEEPINFRA_API_KEY === "string" && env.DEEPINFRA_API_KEY.trim().length >= 16;
}
