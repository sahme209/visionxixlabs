import { useEffect, useState, useSyncExternalStore } from "react";
import { DESKTOP_DISTRIBUTION } from "../lib/distribution";
import { useManagedPolicy } from "../lib/managedPolicyStore";
import { checkForUpdate, closeUpdateAnnouncement, dismissOffer, installUpdate, loadUpdateSupport, startBackgroundUpdateChecks, takeUpdateCheckRequest, upToDateText, useAppUpdates, type UpdatePhase } from "../lib/appUpdates";

function progressText(phase: Extract<UpdatePhase, { kind: "installing" }>): string {
  const mb = (n: number) => (n / 1_048_576).toFixed(1);
  return phase.total ? `Downloading ${mb(phase.downloaded)} of ${mb(phase.total)} MB…` : phase.downloaded ? `Downloading ${mb(phase.downloaded)} MB…` : "Preparing the download…";
}

function NoticeRow({ children, onClose, floating }: { children: string; onClose: () => void; floating?: boolean }) {
  return <div role="status" className={floating ? "app-update-floating" : undefined}><div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-white/10 bg-white/4 px-4 py-2 text-[12px] text-zinc-200">
    <span className="min-w-0 flex-1">{children}</span>
    <button type="button" className="text-zinc-400 hover:text-zinc-200" onClick={onClose}>Close</button>
  </div></div>;
}

/**
 * App-wide notice for a ready update or a withdrawn version, and the result of a check started from the app menu.
 * Also starts the background checks. A check a person starts always ends in a visible answer: up to date, an update,
 * or the reason it couldn't check. `floating` is the copy shown over the sign-in and other screens outside the workspace.
 */
// How many in-workspace notices are mounted; the floating copy steps aside while one is.
let inlineNotices = 0;
const inlineListeners = new Set<() => void>();
function setInline(delta: number) { inlineNotices += delta; inlineListeners.forEach((l) => l()); }

/** The notice for screens outside the workspace (sign-in, loading, access). Hidden while the workspace shows its own. */
export function FloatingAppUpdateNotice() {
  const inline = useSyncExternalStore((l) => { inlineListeners.add(l); return () => inlineListeners.delete(l); }, () => inlineNotices, () => inlineNotices);
  return inline > 0 ? null : <AppUpdateBanner floating />;
}

export function AppUpdateBanner({ floating = false }: { floating?: boolean } = {}) {
  useEffect(() => { if (floating) return; setInline(1); return () => setInline(-1); }, [floating]);
  const policy = useManagedPolicy();
  const policyKnown = policy !== null;
  // The Microsoft Store edition is updated by the Store; organizations that set updateNotices:false decide when to upgrade.
  const enabled = DESKTOP_DISTRIBUTION === "direct" && policyKnown && policy.kind !== "invalid" && !(policy.kind === "ok" && !policy.policy.updateNotices);
  const { support, phase, dismissed, announce, checkRequest } = useAppUpdates();
  useEffect(() => { void loadUpdateSupport(); }, []);
  useEffect(() => startBackgroundUpdateChecks(enabled && support?.supported === true), [enabled, support?.supported]);
  useEffect(() => { if (enabled && takeUpdateCheckRequest()) void checkForUpdate("update"); }, [checkRequest, enabled]);
  const notice = (text: string) => <NoticeRow floating={floating} onClose={closeUpdateAnnouncement}>{text}</NoticeRow>;
  if (announce && DESKTOP_DISTRIBUTION === "direct" && !policyKnown) return notice("Checking for updates…");
  if (announce && !enabled) {
    return notice(DESKTOP_DISTRIBUTION === "microsoft_store" ? UNSUPPORTED.microsoft_store : "Updates for V19 are handled by your organization.");
  }
  if (!enabled) return null;
  if (phase.kind === "installing") {
    return <div role="status" className={`shrink-0 border-b border-white/10 bg-white/4 px-4 py-2 text-[12px] text-zinc-200${floating ? " app-update-floating" : ""}`}>Updating to V19 {phase.offer.version}. {progressText(phase)} V19 restarts when it's done.</div>;
  }
  if (announce && support === null) return notice("Update information is unavailable in this copy of V19.");
  if (announce && support && !support.supported) return notice(UNSUPPORTED[support.reason] ?? UNSUPPORTED.development_build);
  if (announce && (support === undefined || phase.kind === "checking" || phase.kind === "idle")) return notice("Checking for updates…");
  if (announce && phase.kind === "none" && support) return notice(phase.intent === "rollback" ? "There is no earlier release this copy can go back to." : upToDateText(support.installedVersion, phase.checkedAt));
  if (announce && phase.kind === "error") return notice(phase.message);
  if (phase.kind !== "offer" || dismissed === `${phase.offer.kind}:${phase.offer.version}`) return null;
  const { offer } = phase;
  const rollback = offer.kind === "rollback";
  return <div role="status" className={`flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2 text-[12px]${floating ? " app-update-floating" : ""} ${rollback ? "border-amber-500/20 bg-amber-500/8 text-amber-200" : "border-white/10 bg-white/4 text-zinc-200"}`}>
    <span className="min-w-0 flex-1">{rollback
      ? `This version of V19 was withdrawn${offer.reason ? ` (${offer.reason})` : ""}. Go back to ${offer.version}, the last good release.`
      : `V19 ${offer.version} is ready. It installs in under a minute and V19 restarts where you left off.`}</span>
    <button type="button" className="btn-secondary" onClick={() => void installUpdate()}>{rollback ? `Go back to ${offer.version}` : "Update and restart"}</button>
    <button type="button" className="text-zinc-400 hover:text-zinc-200" onClick={dismissOffer}>Later</button>
  </div>;
}

const UNSUPPORTED: Record<string, string> = {
  microsoft_store: "Installed from the Microsoft Store, which installs updates.",
  package_manager: "Installed with your system's package manager (.deb or .rpm), which installs updates. The AppImage updates itself.",
  development_build: "This is a development build, so in-app updates are off.",
};

async function goBack() {
  const offer = await checkForUpdate("rollback");
  if (offer?.kind === "rollback") await installUpdate();
}

/** Settings → About this app: check now, install, and go back one version. */
export function AppUpdateSettings() {
  const { support, phase } = useAppUpdates();
  const [confirmBack, setConfirmBack] = useState(false);
  useEffect(() => { void loadUpdateSupport(); }, []);
  const row = "flex flex-wrap items-center gap-4 border-b border-white/4.5 px-4 py-3.5 last:border-b-0";
  if (support === undefined) return <div className={row}><p className="text-sm text-zinc-400">Checking how this copy of V19 is updated…</p></div>;
  if (!support?.supported) return <div className={row}><div className="min-w-0 flex-1"><p className="text-sm text-zinc-200">Desktop updates</p><p className="mt-1 text-xs leading-5 text-zinc-500">{support ? UNSUPPORTED[support.reason] ?? UNSUPPORTED.development_build : "Update information is unavailable in this copy of V19."}</p></div></div>;

  const busy = phase.kind === "checking" || phase.kind === "installing";
  let status = "V19 checks for updates every six hours. New releases reach everyone in stages over three days, and every update is signature-checked before it installs.";
  if (phase.kind === "checking") status = phase.intent === "rollback" ? "Looking for the previous release…" : "Checking for updates…";
  if (phase.kind === "none") status = phase.intent === "rollback" ? "There is no earlier release this copy can go back to." : upToDateText(support.installedVersion, phase.checkedAt);
  if (phase.kind === "error") status = phase.message;
  if (phase.kind === "installing") status = progressText(phase);

  return <div className={row} data-update-phase={phase.kind}>
    <div className="min-w-0 flex-1">
      <p className="text-sm text-zinc-200">Desktop updates</p>
      <p role="status" className="mt-1 text-xs leading-5 text-zinc-500">{status}</p>
      {phase.kind === "offer" && <p className="mt-1 text-xs leading-5 text-zinc-300">{phase.offer.kind === "rollback" ? `Go back to V19 ${phase.offer.version}. ${phase.offer.reason}` : `V19 ${phase.offer.version} is ready to install.`}</p>}
      {confirmBack && phase.kind !== "offer" && !busy && <p className="mt-1 text-xs leading-5 text-zinc-300">Go back to the previous release? Your workspace, sign-in and settings stay as they are. You can update again at any time.</p>}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {phase.kind === "offer"
        ? <button type="button" className="btn-primary" onClick={() => void installUpdate()}>{phase.offer.kind === "rollback" ? `Go back to ${phase.offer.version}` : "Update and restart"}</button>
        : <button type="button" className="btn-secondary" disabled={busy} onClick={() => { setConfirmBack(false); void checkForUpdate("update"); }}>Check for updates</button>}
      {phase.kind !== "offer" && (confirmBack
        ? <><button type="button" className="btn-secondary" disabled={busy} onClick={() => { setConfirmBack(false); void goBack(); }}>Go back now</button>
            <button type="button" className="text-xs text-zinc-400 hover:text-zinc-200" onClick={() => setConfirmBack(false)}>Cancel</button></>
        : <button type="button" className="btn-secondary" disabled={busy} onClick={() => setConfirmBack(true)}>Go back to previous version</button>)}
    </div>
  </div>;
}
