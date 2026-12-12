"use client";
/**
 * Why a deploy failed, above its output: the cause in one sentence, the line of output that shows it, and the one next
 * step (a setting, a variable, more memory, or another try) as a button. The rules live in lib/hosting/hostingFailure.ts.
 */
import type { FailureExplanation, FailureFix } from "@/lib/hosting/hostingFailure";

const STAGE: Record<FailureExplanation["stage"], string> = { build: "Failed while building", download: "Failed while downloading the image", pre_deploy: "Failed in the pre-deploy command", start: "Failed while starting", health: "Failed its health check" };

export function FailureCard({ failure, previousSha, onFix, canEdit }: { failure: FailureExplanation; previousSha: string | null; onFix: (fix: FailureFix) => void; canEdit: boolean }) {
  // Settings, Scaling and variables are for owners and admins; another deploy is open to whoever can deploy.
  const fix = failure.fix && (canEdit || failure.fix.action === "deploy_again") ? failure.fix : null;
  return (
    <section className="hosting-failure" aria-label="Why this deploy failed">
      <p className="hosting-eyebrow">{STAGE[failure.stage]}{previousSha ? <> · <span className="hosting-mono normal-case">{previousSha}</span> kept serving</> : null}</p>
      <h3 className="hosting-failure-title">{failure.title}</h3>
      <p className="mt-1 text-sm text-zinc-300">{failure.detail}</p>
      {failure.evidence && <pre className="hosting-failure-line"><code>{failure.evidence}</code></pre>}
      {fix && <button type="button" className="hosting-btn hosting-btn-primary mt-3 text-xs" onClick={() => onFix(fix)}>{fix.label}</button>}
    </section>
  );
}
