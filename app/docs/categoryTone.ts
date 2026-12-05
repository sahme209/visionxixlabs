/**
 * Per-category tone classes for the public docs page. Kept in its
 * own module so the server component stays free of inline ternary
 * spaghetti.
 */

export const CATEGORY_TONE: Record<string, string> = {
  operator:      "bg-white/3 text-zinc-300 border-white/18",
  providers:     "bg-white/6 text-zinc-300 border-white/30",
  telemetry:     "bg-white/3 text-zinc-300 border-white/18",
  security:      "bg-rose-500/6 text-rose-300 border-rose-500/30",
  cost:          "bg-emerald-500/6 text-emerald-300 border-emerald-500/30",
  containers:    "bg-sky-500/6 text-sky-300 border-sky-500/30",
  autonomy:      "bg-white/3 text-zinc-300 border-white/18",
  notifications: "bg-white/3 text-zinc-300 border-white/18",
  audit:         "bg-zinc-500/6 text-zinc-300 border-zinc-500/30",
  setup:         "bg-zinc-500/6 text-zinc-300 border-zinc-500/30",
  default:       "bg-white/4 text-zinc-300 border-white/8",
};
