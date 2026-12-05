/**
 * One button vocabulary for the founder console, so the next step always looks the same.
 * Primary: solid white, for the one action a section is asking for. Secondary: outlined, for the rest.
 * No tinted or glowing fills (Samir's rule: no glare anywhere).
 */
const BASE =
  "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50";

export const BTN_PRIMARY = `${BASE} bg-white text-black hover:bg-zinc-200`;
export const BTN_SECONDARY = `${BASE} border border-white/15 bg-white/[0.04] text-zinc-100 hover:border-white/30 hover:bg-white/[0.08]`;
