import { readCrashGroups } from "@/lib/crashReports/crashReportStore.server";

export const dynamic = "force-dynamic";

/**
 * Desktop crash reports, grouped by bug. Reports are opt-in and carry no account,
 * workspace or personal data, so this page cannot say who crashed, only what broke.
 * The layout has already checked that the viewer is the founder.
 */
export default async function FounderCrashesPage() {
  const groups = await readCrashGroups(30);
  const total = groups?.reduce((sum, group) => sum + group.count, 0) ?? 0;
  return (
    <div className="mx-auto max-w-5xl">
      <h1 className="text-lg font-semibold tracking-tight">Desktop crashes</h1>
      <p className="mt-1 max-w-3xl text-sm text-zinc-400">
        Last 30 days. Only from people who turned on &ldquo;Send crash reports&rdquo; in desktop Settings. Each report is scrubbed on the device and again here, and has no account or workspace attached, so this shows what broke, not who it happened to. Reports are kept 90 days.
      </p>
      {groups === null && <p className="mt-6 rounded-lg border border-amber-500/20 bg-amber-500/8 p-4 text-sm text-amber-200">Crash reports can&apos;t be read right now. The storage table may not be set up yet.</p>}
      {groups !== null && groups.length === 0 && <p className="mt-6 rounded-lg border border-white/8 p-4 text-sm text-zinc-400">No crash reports in the last 30 days.</p>}
      {groups !== null && groups.length > 0 && <>
        <p className="mt-4 text-xs text-zinc-500">{total} {total === 1 ? "report" : "reports"} in {groups.length} {groups.length === 1 ? "group" : "groups"}</p>
        <ul className="mt-3 divide-y divide-white/6 rounded-lg border border-white/8">
          {groups.map(group => (
            <li key={group.fingerprint} className="p-4">
              <div className="flex items-baseline justify-between gap-4">
                <p className="font-mono text-[13px] text-zinc-100 break-all">{group.message}</p>
                <span className="shrink-0 text-sm tabular-nums text-zinc-300">{group.count}×</span>
              </div>
              {group.topFrame && <p className="mt-1 font-mono text-[11px] text-zinc-500 break-all">{group.topFrame}</p>}
              <p className="mt-2 text-[11px] text-zinc-500">
                {kindLabel(group.kind)} · screens: {group.views.join(", ")} · versions: {group.versions.join(", ")} · {group.platforms.join(", ")} · last seen {new Date(group.lastSeen).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC
              </p>
            </li>
          ))}
        </ul>
      </>}
    </div>
  );
}

function kindLabel(kind: string): string {
  switch (kind) {
    case "window_error": return "Uncaught error";
    case "unhandled_rejection": return "Unhandled promise";
    case "view_render": return "Screen failed to draw";
    case "native_panic": return "Native crash";
    default: return kind;
  }
}
