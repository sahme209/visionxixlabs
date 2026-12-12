/**
 * Deploy lanes — what to look at first. Pure decisions shared by the cockpit and desktop "Who's
 * deploying" boards: which environments need the viewer now (their turn, an overlap, a hold about to run
 * out, their place in line), the order to show environments in, how much of a hold is used, and how
 * fresh the board is. No React, no I/O.
 */
import { durationWords, ordinal, V19_TURN_MINUTES } from "./laneKernel";
import type { BoardEnvironment, LaneBoardData } from "./lanePresentation";

/** A hold this far through its limit is flagged so someone checks it before V19 ends it. */
export const NEAR_LIMIT_FRACTION = 0.75;

export type FocusTone = "failed" | "attention" | "running";

export interface HoldGauge {
  usedMinutes: number;
  limitMinutes: number;
  /** 0..1, clamped. */
  fraction: number;
  minutesLeft: number;
  tone: FocusTone;
  /** "38 of 60 min used" or "Turn: 4 of 15 min to start". */
  words: string;
}

/** How much of the holder's time is used: a V19 turn against its 15 minutes, any other hold against the limit. */
export function holdGauge(env: Pick<BoardEnvironment, "holder" | "maxHoldMinutes" | "mode"> & { holders?: BoardEnvironment["holders"] }): HoldGauge | null {
  if (env.mode === "off") return null;
  // One deploy per repository: show the hold closest to its limit.
  const all = env.holders?.length ? env.holders : env.holder ? [env.holder] : [];
  let best: HoldGauge | null = null;
  for (const h of all) {
    const g = gaugeFor(h, env.maxHoldMinutes);
    if (!best || g.fraction > best.fraction) best = g;
  }
  return best;
}

function gaugeFor(h: NonNullable<BoardEnvironment["holder"]>, maxHoldMinutes: number): HoldGauge {
  const isV19Turn = h.state === "turn" && (h.source === "v19_deploy" || h.source === "pipeline");
  const limitMinutes = isV19Turn ? V19_TURN_MINUTES : maxHoldMinutes;
  const usedMinutes = Math.max(0, h.minutes);
  const fraction = limitMinutes > 0 ? Math.min(1, usedMinutes / limitMinutes) : 1;
  const minutesLeft = Math.max(0, limitMinutes - usedMinutes);
  const tone: FocusTone = fraction >= 1 ? "failed" : fraction >= NEAR_LIMIT_FRACTION ? "attention" : "running";
  const words = isV19Turn
    ? `${durationWords(minutesLeft)} left to start`
    : `${durationWords(usedMinutes)} of ${durationWords(limitMinutes)} used`;
  return { usedMinutes, limitMinutes, fraction, minutesLeft, tone, words };
}

export type FocusKind = "your_turn" | "overlap" | "near_limit" | "in_line";

export interface FocusItem {
  id: string;
  kind: FocusKind;
  environmentId: string;
  tone: FocusTone;
  /** Short, plain: "Your turn on Production". */
  title: string;
  /** What to do or what is happening, one sentence. */
  detail: string;
  /** Owners/admins may release a hold that is about to run out. */
  releaseClaimId: string | null;
}

const RANK: Record<FocusKind, number> = { your_turn: 0, overlap: 1, near_limit: 2, in_line: 3 };

/** The things on the board that need this person, most urgent first. Empty when nothing does. */
export function whatNeedsYou(board: Pick<LaneBoardData, "environments" | "canManage">): FocusItem[] {
  const items: FocusItem[] = [];
  for (const env of board.environments) {
    const holders = env.holders?.length ? env.holders : env.holder ? [env.holder] : [];
    for (const h of holders) {
      const gauge = env.mode === "off" ? null : gaugeFor(h, env.maxHoldMinutes);
      if (h.mine && h.state === "turn" && h.source === "v19_deploy") {
        items.push({ id: `turn:${h.claimId}`, kind: "your_turn", environmentId: env.environmentId, tone: "attention", title: `Your turn on ${env.name}`,
          detail: `Deploy ${h.repositoryFullName}${h.ref ? `@${h.ref}` : ""} now: ${gauge ? gauge.words : `you have ${V19_TURN_MINUTES} minutes to start`}, then the next person goes.`, releaseClaimId: null });
      }
      if (h.state === "active" && gauge && gauge.fraction >= NEAR_LIMIT_FRACTION) {
        const over = gauge.fraction >= 1;
        items.push({ id: `limit:${h.claimId}`, kind: "near_limit", environmentId: env.environmentId, tone: over ? "failed" : "attention",
          title: over ? `${env.name} hold is at its limit` : `${env.name} hold is nearly up`,
          detail: `${h.mine ? "Your" : `${h.actorLabel}'s`} deploy of ${h.repositoryFullName} has held it for ${durationWords(gauge.usedMinutes)} of its ${durationWords(gauge.limitMinutes)}. ${over ? "V19 lets the next deploy go on its next check." : `V19 lets the next deploy go in ${durationWords(gauge.minutesLeft)}.`}${h.mine ? " If it finished, nothing to do." : " Check it is still really running."}`,
          releaseClaimId: board.canManage && !h.mine ? h.claimId : null });
      }
    }
    if (env.overlap) {
      const who = env.running.map((r) => r.actorLabel);
      items.push({ id: `overlap:${env.environmentId}`, kind: "overlap", environmentId: env.environmentId, tone: "failed", title: `Two deploys at once on ${env.name}`,
        detail: `${who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who[who.length - 1]}` : "Several people"} are deploying together. Check neither overwrote the other${env.mode === "off" ? ", and consider one at a time" : ""}.`, releaseClaimId: null });
    }
    const mine = env.queue.find((q) => q.mine);
    if (mine && mine.position !== null) {
      const h = env.mode === "one_per_repository" ? holders.find((x) => x.repositoryFullName.toLowerCase() === mine.repositoryFullName.toLowerCase()) ?? null : holders[0] ?? null;
      const gauge = h && env.mode !== "off" ? gaugeFor(h, env.maxHoldMinutes) : null;
      items.push({ id: `line:${mine.claimId}`, kind: "in_line", environmentId: env.environmentId, tone: "running", title: `You're ${ordinal(mine.position)} in line for ${env.mode === "one_per_repository" ? `${mine.repositoryFullName} on ` : ""}${env.name}`,
        detail: `${h ? `${h.mine ? "You hold it" : `${h.actorLabel} holds it`}${gauge && h.state === "active" ? ` (${durationWords(gauge.usedMinutes)} so far)` : ""}. ` : ""}V19 tells you when it's your turn.`, releaseClaimId: null });
    }
  }
  return items.sort((a, b) => RANK[a.kind] - RANK[b.kind]);
}

/** Environments ordered by what needs looking at: overlaps and your turn first, quiet lanes last; ties keep their order. */
export function orderEnvironments<T extends BoardEnvironment>(envs: readonly T[]): T[] {
  const rank = (e: BoardEnvironment) => {
    if (e.overlap) return 0;
    if ((e.holders?.length ? e.holders : e.holder ? [e.holder] : []).some((h) => h.mine && h.state === "turn")) return 1;
    const g = holdGauge(e);
    if (g && g.fraction >= NEAR_LIMIT_FRACTION) return 2;
    if (e.queue.some((q) => q.mine)) return 3;
    if (e.holder || e.running.length) return 4;
    if (e.queue.length) return 5;
    return e.mode !== "off" ? 6 : 7;
  };
  return envs.map((e, i) => ({ e, i })).sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map((x) => x.e);
}

/** Board refreshes this often; past twice that without a good read, it says so instead of looking live. */
export const STALE_AFTER_MS = 35_000;

/** "Live · updated 4 s ago", or a plain warning once the board stopped updating. */
export function freshness(lastOkAt: number | null, now: number, failing: boolean): { stale: boolean; words: string } {
  if (lastOkAt === null) return { stale: failing, words: failing ? "Not read yet, trying again" : "Reading…" };
  const s = Math.max(0, Math.round((now - lastOkAt) / 1000));
  const ago = s < 5 ? "just now" : s < 60 ? `${s} s ago` : `${durationWords(Math.floor(s / 60))} ago`;
  if (now - lastOkAt > STALE_AFTER_MS) return { stale: true, words: `Last updated ${ago}${failing ? ", trying again" : ""}. What you see may be out of date.` };
  return { stale: false, words: `Live · updated ${ago}` };
}
