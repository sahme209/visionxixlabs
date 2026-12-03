"use client";

import Link from "next/link";
import { SampleFirstDeploy } from "@/components/shared/SampleFirstDeploy";

/** Public guided version: same walkthrough as the cockpit, nothing recorded anywhere. */
export function GuidedFirstDeploy() {
  return (
    <SampleFirstDeploy
      allowDownload
      storageKey="v19-first-deploy-public-v1"
      next={
        <div>
          <h4 className="text-sm font-medium text-zinc-100">Do it with your own services</h4>
          <p className="mt-1 text-[13px] leading-5 text-zinc-400">Create a free workspace, connect GitHub and invite an approver. Every real deploy keeps a receipt like this one.</p>
          <Link href="/auth/signup" className="mt-3 inline-flex min-h-9 items-center rounded-lg bg-zinc-100 px-3.5 text-[13px] font-medium text-zinc-950 hover:bg-white">Create a free workspace</Link>
        </div>
      }
    />
  );
}
