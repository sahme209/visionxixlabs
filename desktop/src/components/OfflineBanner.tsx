import { useConnectivity } from "../lib/offline/connectivity";
import { QUEUED_VOTE_MAX_AGE_MINUTES, useVoteQueue } from "../lib/voteQueue";

/**
 * One app-wide offline notice. Says what is on screen (saved data and how old
 * it is), what is paused, and the one thing that will be sent later.
 */
export function OfflineBanner() {
  const { online, reason, showingSavedDataFrom } = useConnectivity();
  const queuedVotes = useVoteQueue().length;
  if (online) return null;
  const saved = showingSavedDataFrom ? new Date(showingSavedDataFrom) : null;
  const savedLabel = saved && Number.isFinite(saved.getTime())
    ? saved.toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })
    : null;
  return (
    <div role="status" aria-live="polite" className="shrink-0 border-b border-amber-500/20 bg-amber-500/8 px-4 py-2 text-[12px] leading-5 text-amber-200">
      <p>
        <strong className="font-medium">{reason === "device" ? "You're offline." : "V19 can't reach its service right now."}</strong>{" "}
        {savedLabel ? <>Showing data saved on this device at <time dateTime={showingSavedDataFrom ?? undefined}>{savedLabel}</time>, so it may be out of date. </> : "Lists may be out of date. "}
        Deploys, merges and other changes are paused: nothing is sent while offline, and nothing starts by itself when you reconnect.
      </p>
      {queuedVotes > 0 && <p className="mt-0.5 text-amber-200/80">
        {queuedVotes === 1 ? "1 approval vote" : `${queuedVotes} approval votes`} you cast will be sent once you're back, if that's within {QUEUED_VOTE_MAX_AGE_MINUTES} minutes of casting.
      </p>}
    </div>
  );
}
