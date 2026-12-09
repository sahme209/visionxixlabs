"use client";

/**
 * Role change with a preview: picking a role says at once what the person gains and loses
 * (lib/iam/roleChangePreview.ts). The form posts to /api/team/role exactly as before; the server still decides.
 */

import { useState } from "react";
import { previewRoleChange, type RoleChangeInput } from "@/lib/iam/roleChangePreview";
import "@/lib/iam/accessMap.css";

export interface RoleChangeFormProps {
  membershipId: string;
  email: string;
  options: { value: string; label: string }[];
  hidden: [string, string][];
  /** Absent when the preview data couldn't be built: the form still works, without the preview. */
  preview: Omit<RoleChangeInput, "to"> | null;
  currentRole: string;
  /** A narrower role that keeps everything the person used in 90 days (lib/iam/unusedAccess.ts). Picking it only fills the form. */
  suggestion?: { role: string; label: string; sentence: string } | null;
}

export function RoleChangeForm({ membershipId, email, options, hidden, preview, currentRole, suggestion }: RoleChangeFormProps) {
  const [to, setTo] = useState(currentRole);
  const result = preview ? previewRoleChange({ ...preview, to }) : null;
  const changed = to !== currentRole;
  const toLabel = options.find((o) => o.value === to)?.label ?? to;
  return (
    <form action="/api/team/role" method="POST" className="rc">
      {hidden.map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
      <input type="hidden" name="membershipId" value={membershipId} />
      <div className="rc-row">
        <select
          name="role"
          value={to}
          onChange={(e) => setTo(e.target.value)}
          className="h-8 rounded-lg border border-white/10 bg-[#171717] px-2 text-xs text-zinc-200 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-zinc-400"
          aria-label={`Role for ${email}`}
          aria-describedby={`rc-${membershipId}`}
        >
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
        <button type="submit" className="cockpit-btn" disabled={!changed} aria-disabled={!changed}>
          {changed ? `Make ${toLabel}` : "Update"}
        </button>
      </div>
      {suggestion && to === currentRole && options.some((o) => o.value === suggestion.role) && (
        <p className="rc-suggest">{suggestion.sentence}<button type="button" onClick={() => setTo(suggestion.role)}>Try {suggestion.label}</button></p>
      )}
      <div id={`rc-${membershipId}`} aria-live="polite" className="rc-preview">
        {changed && result && (
          <>
            <p className="rc-sentence">
              {result.gains.length > 0 && <span className="rc-chip" data-tone="gain">+{result.gains.length}</span>}
              {result.losses.length > 0 && <span className="rc-chip" data-tone="loss">−{result.losses.length}</span>}
              {result.sentence}
            </p>
            {result.notes.map((n) => <p key={n.text} className="rc-note" data-tone={n.tone}>{n.text}</p>)}
          </>
        )}
      </div>
    </form>
  );
}
