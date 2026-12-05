import { ROLE_TEMPLATES } from "@/lib/members/roleTemplates";

/**
 * Role templates on the Members page: four jobs (Auditor, Approver, Operator, Admin), each mapped to
 * one built-in role. Admins get an "Invite as" link that preselects the role in the invite form.
 */
export function RoleTemplatesPanel({ canInvite }: { canInvite: boolean }) {
  return (
    <section aria-labelledby="role-templates-heading" className="mb-6 rounded-xl border border-white/8 bg-white/1.5 p-5">
      <h2 id="role-templates-heading" className="text-sm font-medium text-zinc-100">Role templates</h2>
      <p className="mt-1 max-w-2xl text-xs leading-5 text-zinc-400">Pick the job someone does and V19 uses the matching built-in role. Templates add no extra power; the server checks the role on every request. Every role is free; there is no per-member charge.</p>
      <ul className="mt-4 grid gap-3 sm:grid-cols-2">
        {ROLE_TEMPLATES.map((t) => (
          <li key={t.id} className="flex flex-col rounded-lg border border-white/8 bg-[#141414] p-4">
            <p className="text-sm font-medium text-zinc-100">{t.label} <span className="text-xs font-normal text-zinc-500">· {t.roleLabel} role</span></p>
            <p className="mt-1 text-xs leading-5 text-zinc-400">{t.summary}</p>
            <p className="mt-3 text-[11px] uppercase tracking-[0.14em] text-zinc-500">Can</p>
            <ul className="mt-1 space-y-0.5 text-xs leading-5 text-zinc-300">{t.can.map((c) => <li key={c}>{c}</li>)}</ul>
            <p className="mt-2 text-[11px] uppercase tracking-[0.14em] text-zinc-500">Cannot</p>
            <ul className="mt-1 space-y-0.5 text-xs leading-5 text-zinc-500">{t.cannot.map((c) => <li key={c}>{c}</li>)}</ul>
            {t.nextStep && <p className="mt-2 text-xs leading-5 text-zinc-400">{t.nextStep} <a href="/control/governance#approver-groups-heading" className="text-zinc-200 underline underline-offset-2">Approver groups</a></p>}
            {canInvite && <a href={`/control/members?template=${t.id}#invite-heading`} className="mt-auto inline-flex pt-3 text-xs text-zinc-200 underline underline-offset-4">Invite as {t.label.toLowerCase()}</a>}
          </li>
        ))}
      </ul>
      {canInvite && <p className="mt-3 text-xs leading-5 text-zinc-500">To move an existing member, choose the role shown on the template in their row on the People tab.</p>}
    </section>
  );
}
