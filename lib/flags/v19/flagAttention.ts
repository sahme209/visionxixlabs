/**
 * What needs a person's eye on the Flags screens, in order. Pure and client-safe: the cockpit's Flags page and the
 * desktop's Changes → Flags both use it, so the two read the same way.
 *
 *   act    — someone has to do something: a change waits for approval, V19 turned a flag back off, or a change
 *            was refused (the last two only while they are fresh, 24 hours)
 *   watch  — a change is moving on its own: rolling out, held by a freeze, or scheduled
 *   calm   — nothing in flight
 *
 * Flags are shown most urgent first, so the next action is at the top of the screen.
 */

export interface AttentionFlip {
  id: string; environment: string; enabled: boolean; status: string; steps?: number[]; currentStep?: number; currentPercent: number | null;
  scheduledFor: string | null; nextStepAt: string | null; holdReason: string | null; blockedReason: string | null; revertedReason: string | null;
  createdAt: string; completedAt?: string | null;
}
export interface AttentionFlag {
  key: string; name: string;
  environments: Array<{ environment: string; tier: string; state: { enabled: boolean; rolloutPercent: number }; openFlip: AttentionFlip | null }>;
  recentFlips: AttentionFlip[];
}

export type AttentionLevel = "act" | "watch" | "calm";
export interface FlagAttention { level: AttentionLevel; /** One plain sentence; empty when calm. */ headline: string; environment?: string }

const FRESH_MS = 24 * 60 * 60 * 1000;
const RANK: Record<AttentionLevel, number> = { act: 0, watch: 1, calm: 2 };

/** "in 12 min", "in 2 h", "now" — how long until an ISO time. */
export function untilText(iso: string | null, now: Date): string {
  if (!iso) return "";
  const ms = Date.parse(iso) - now.getTime();
  if (!Number.isFinite(ms) || ms <= 60_000) return "now";
  const min = Math.round(ms / 60_000);
  if (min < 60) return `in ${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `in ${h} h` : `in ${Math.round(h / 24)} days`;
}

function fresh(f: AttentionFlip, now: Date): boolean {
  const at = Date.parse(f.completedAt ?? f.createdAt);
  return Number.isFinite(at) && now.getTime() - at < FRESH_MS;
}

export function flagAttention(flag: AttentionFlag, now: Date): FlagAttention {
  const open = flag.environments.filter(e => e.openFlip).map(e => ({ env: e, flip: e.openFlip! }));
  // Production first within the same level: it is where a change matters most.
  open.sort((a, b) => Number(b.env.tier === "prod") - Number(a.env.tier === "prod"));

  const waiting = open.find(o => o.flip.status === "awaiting_approval");
  if (waiting) return { level: "act", environment: waiting.env.environment, headline: `Waiting for a second person to approve turning it ${waiting.flip.enabled ? "on" : "off"} in ${waiting.env.environment}.` };

  const reverted = flag.recentFlips.find(f => f.status === "reverted" && fresh(f, now));
  if (reverted) return { level: "act", environment: reverted.environment, headline: `V19 turned it back off in ${reverted.environment}${reverted.revertedReason ? `: ${reverted.revertedReason}` : "."}` };

  const refused = flag.recentFlips.find(f => f.status === "blocked" && fresh(f, now));
  if (refused && !open.some(o => o.env.environment === refused.environment)) return { level: "act", environment: refused.environment, headline: `A change in ${refused.environment} was refused. Check the reason below and try again when it allows.` };

  const held = open.find(o => o.flip.status === "rolling_out" && o.flip.holdReason);
  if (held) return { level: "watch", environment: held.env.environment, headline: `Paused at ${held.flip.currentPercent ?? 0}% in ${held.env.environment}: ${held.flip.holdReason}` };

  const rolling = open.find(o => o.flip.status === "rolling_out");
  if (rolling) {
    const next = untilText(rolling.flip.nextStepAt, now);
    return { level: "watch", environment: rolling.env.environment, headline: `Rolling out in ${rolling.env.environment}: ${rolling.flip.currentPercent ?? 0}% now${next ? `, next step ${next}` : ""}.` };
  }

  const scheduled = open.find(o => o.flip.status === "scheduled");
  if (scheduled) return { level: "watch", environment: scheduled.env.environment, headline: `Turns ${scheduled.flip.enabled ? "on" : "off"} in ${scheduled.env.environment} ${untilText(scheduled.flip.scheduledFor, now)}.` };

  return { level: "calm", headline: "" };
}

/** Most urgent first; within a level, keep the server's order (newest flags first). Stable. */
export function sortByAttention<F extends AttentionFlag>(flags: readonly F[], now: Date): Array<{ flag: F; attention: FlagAttention }> {
  return flags.map((flag, i) => ({ flag, attention: flagAttention(flag, now), i }))
    .sort((a, b) => RANK[a.attention.level] - RANK[b.attention.level] || a.i - b.i)
    .map(({ flag, attention }) => ({ flag, attention }));
}

export interface TrackStep { percent: number; state: "done" | "current" | "next" }
/**
 * The rollout as a row of steps (10 → 50 → 100) with the one serving now marked. Turning off is one step to 0.
 * Without a running change, the track shows what is served now as a single step.
 */
export function rolloutTrack(env: { state: { enabled: boolean; rolloutPercent: number }; openFlip: AttentionFlip | null }): TrackStep[] {
  const f = env.openFlip;
  if (!f || !f.enabled || !f.steps?.length) {
    if (f && !f.enabled) return [{ percent: 0, state: f.status === "rolling_out" ? "current" : "next" }];
    return [{ percent: env.state.enabled ? env.state.rolloutPercent : 0, state: "current" }];
  }
  const cur = f.currentStep ?? -1;
  return f.steps.map((percent, i) => ({ percent, state: i < cur ? "done" : i === cur ? "current" : "next" }));
}

/** Whether anything on the screen moves on its own, so the screen should re-read itself while it is open. */
export function anythingMoving(flags: readonly AttentionFlag[]): boolean {
  return flags.some(f => f.environments.some(e => e.openFlip && ["scheduled", "awaiting_approval", "rolling_out"].includes(e.openFlip.status)));
}
