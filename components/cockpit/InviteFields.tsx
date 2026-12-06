"use client";
/**
 * The email and role fields of the members invite form, with "Let the Agent set this up" above them.
 * The Agent fills only an email the person typed and a role from this list; the form's own Send
 * invite still decides, so the invite permission and audit stay as they are.
 */
import { useState } from "react";
import { SetupAssist } from "./SetupAssist";

const field = "w-full rounded-sm border border-white/6 bg-white/2 px-3 py-2 text-[13px] text-zinc-200 placeholder:text-zinc-600 focus:outline-hidden focus:border-emerald-500/40 transition-colors";

export function InviteFields({ roles, defaultRole }: { roles: Array<{ value: string; label: string }>; defaultRole: string }) {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState(defaultRole);
  return (
    <>
      <SetupAssist task="member_invite" options={{ role: roles }} onApply={(v) => {
        if (typeof v.email === "string") setEmail(v.email);
        if (typeof v.role === "string" && roles.some((r) => r.value === v.role)) setRole(v.role);
      }} />
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor="email" className="text-xs text-zinc-400 mb-1.5 block">Email address</label>
          <input id="email" name="email" type="email" required maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder="teammate@company.com" className={field} />
        </div>
        <div>
          <label htmlFor="role" className="text-xs text-zinc-400 mb-1.5 block">Workspace role</label>
          <select id="role" name="role" value={role} onChange={(e) => setRole(e.target.value)} className={field}>
            {roles.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
        </div>
      </div>
    </>
  );
}
