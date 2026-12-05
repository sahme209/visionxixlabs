/**
 * TeamInviteButton — Phase 639.
 *
 * Submit button for the team-invite form. The server emails the invite
 * when email is set up, then redirects with notice=invite_emailed (or
 * invite_sent when it couldn't email) and hands the link to Members once
 * in an HTTP-only cookie, never in the address bar.
 */

"use client";

import { UserPlusIcon } from "@heroicons/react/24/outline";

export function TeamInviteButton() {
  return (
    <button
      type="submit"
      className="inline-flex h-8 items-center gap-2 rounded-lg bg-zinc-100 px-3 text-xs font-medium text-zinc-900 hover:bg-white focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-400"
    >
      <UserPlusIcon className="h-3.5 w-3.5" />
      Send invitation
    </button>
  );
}
