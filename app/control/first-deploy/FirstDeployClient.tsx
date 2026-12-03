"use client";

import Link from "next/link";
import { useCallback } from "react";
import { SampleFirstDeploy } from "@/components/shared/SampleFirstDeploy";

/** Records completion once (best-effort: a failed note never blocks the walkthrough). */
export function FirstDeployClient() {
  const onComplete = useCallback(async (headHash: string) => {
    await fetch("/api/control/onboarding/sample-deploy", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ headHash }) }).catch(() => undefined);
  }, []);
  return (
    <SampleFirstDeploy
      allowDownload
      storageKey="v19-first-deploy-workspace-v1"
      onComplete={onComplete}
      next={
        <div>
          <h4 className="text-sm font-medium text-zinc-100">Now do it for real</h4>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] leading-5 text-zinc-300">
            <li><Link href="/control/integrations" className="underline underline-offset-4">Connect GitHub</Link> so V19 can see your repositories.</li>
            <li><Link href="/control/import" className="underline underline-offset-4">Create or import environments</Link> from Harness, Octopus or GitHub Actions.</li>
            <li><Link href="/control/members" className="underline underline-offset-4">Invite an approver</Link>: production approvals come from someone other than the person deploying.</li>
            <li>Deploy from the <Link href="/control/desktop" className="underline underline-offset-4">desktop app</Link> or your CI. Each real deploy keeps a receipt like this one.</li>
          </ol>
          <Link href="/control" className="mt-3 inline-flex text-xs text-zinc-400 underline underline-offset-4">Back to Overview</Link>
        </div>
      }
    />
  );
}
