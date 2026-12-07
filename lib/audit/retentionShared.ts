/** Browser-safe retention constants and messages, shared by the kernel, cockpit and desktop app. */
export const RETENTION_MIN_DAYS = 365;
export const RETENTION_MAX_DAYS = 3650;
export const RETENTION_COOLING_OFF_DAYS = 7;
/** Sealed windows removed per workspace per run; the next hourly run continues. */
export const RETENTION_MAX_WINDOWS_PER_RUN = 20;
export const LEGAL_HOLD_NAME_MAX = 120;
export const LEGAL_HOLD_TEXT_MAX = 1000;

export const RETENTION_ERROR_TEXT: Record<string, string> = {
  retention_days_invalid: `Choose a retention period from ${RETENTION_MIN_DAYS} to ${RETENTION_MAX_DAYS} days, or keep everything.`,
  require_streamed_invalid: "The streaming setting must be on or off.",
  hold_name_required: "Give the legal hold a name.",
  hold_reason_required: "Say why the history must be kept.",
  hold_text_too_long: "Shorten the name, matter or reason.",
  hold_dates_invalid: "The hold's start must be before its end.",
  hold_not_found: "That legal hold no longer exists or was already released.",
  owner_required: "Only workspace owners can change retention or release a legal hold.",
  admin_required: "Only workspace owners and admins can place a legal hold.",
  release_note_required: "Say why the hold is being released.",
  signing_key_required: "Audit history can only be removed when the audit signing key is set, so removals are provable.",
};

export function retentionErrorText(code: string): string {
  return RETENTION_ERROR_TEXT[code] ?? "That didn't work. Try again.";
}

/** The read model the cockpit, desktop app and API share (GET .../audit/retention). */
export interface RetentionViewData {
  policy: { retentionDays: number | null; pendingRetentionDays: number | null; pendingEffectiveAt: string | null; requireStreamed: boolean; updatedAt: string | null; lastRunAt: string | null; lastRunPurged: number; lastRunStoppedBy: string | null };
  holds: Array<{ id: string; name: string; reason: string; matter: string | null; fromDate: string | null; toDate: string | null; createdByUserId: string; createdAt: string; releasedAt: string | null; releasedByUserId: string | null; releaseNote: string | null; active: boolean }>;
  activeHoldCount: number;
  seals: { total: number; purged: number; oldestKeptFrom: string | null };
  next: { cutoff: string | null; windows: number; held: number; stoppedBy: string };
  signingKeyConfigured: boolean;
  streams: { enabled: number };
  checkedAt: string;
}

/** Retention periods offered in the cockpit and desktop app (any whole number of days in range works over the API). */
export const RETENTION_CHOICES: ReadonlyArray<{ days: number | null; label: string }> = [
  { days: null, label: "Keep everything (default)" },
  { days: 365, label: "1 year" },
  { days: 730, label: "2 years" },
  { days: 1095, label: "3 years" },
  { days: 2190, label: "6 years" },
  { days: 2555, label: "7 years" },
  { days: 3650, label: "10 years" },
];

export function retentionPeriodText(days: number | null): string {
  if (days === null) return "everything is kept";
  const choice = RETENTION_CHOICES.find((c) => c.days === days);
  return choice ? choice.label : `${days} days`;
}

/** Why the next run would stop where it does, in plain words. */
export function retentionStopText(stoppedBy: string): string {
  switch (stoppedBy) {
    case "retention_off": return "Nothing is removed: this workspace keeps all audit history.";
    case "done": return "Everything older than the retention period has been removed.";
    case "not_old_enough": return "Nothing else is old enough to remove yet.";
    case "not_streamed": return "Waiting: the next old window hasn't been delivered by an audit stream or kept in the sealed archive yet, so it is kept until a copy exists outside V19.";
    case "batch_limit": return "More old history is due; the hourly job removes it in batches.";
    case "signing_key_required": return "Paused: removals need the audit signing key so each one is provable.";
    case "window_altered": return "Stopped: an old window no longer matches its seal, so it was kept as evidence and the integrity alert was sent.";
    case "conflict": return "Another run was removing the same window; the next run continues.";
    default: return "";
  }
}
