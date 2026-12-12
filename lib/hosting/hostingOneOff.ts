/**
 * One-off commands: run a command once in the live version of an app in one environment
 * (a migration, a backfill, a console task), like Render's one-off jobs or Heroku's run.
 * Pure rules; the store and the agent do the I/O.
 */
export const ONE_OFF_MAX_COMMAND = 2000;
export const ONE_OFF_MAX_PENDING = 3;

export type OneOffCheck = { ok: true; command: string } | { ok: false; error: "command_required" | "command_too_long" | "command_has_null" };

export function validateOneOffCommand(raw: unknown): OneOffCheck {
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "command_required" };
  const command = raw.trim();
  if (command.length > ONE_OFF_MAX_COMMAND) return { ok: false, error: "command_too_long" };
  if (command.includes("\u0000")) return { ok: false, error: "command_has_null" };
  return { ok: true, command };
}

/** A job name the agent accepts (lower case, starts with a letter or digit, at most 40 characters). */
export function oneOffName(now: Date, salt: string): string {
  const tail = (now.getTime().toString(36) + salt.replace(/[^a-z0-9]/g, "").slice(-6)).slice(-14);
  return `one-off-${tail}`;
}

/** What the activity line and the audit show: the first line, at most 120 characters. */
export function oneOffLabel(command: string): string {
  const first = command.split("\n")[0];
  const cut = first.length > 120 ? `${first.slice(0, 119)}…` : first;
  return command.includes("\n") ? `${cut} (+${command.split("\n").length - 1} more lines)` : cut;
}
