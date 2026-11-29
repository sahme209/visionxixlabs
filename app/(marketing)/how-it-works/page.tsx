/**
 * /how-it-works — animated walkthrough of the 10-agent council.
 */

import type { Metadata } from "next";
import { HowItWorksClient } from "./HowItWorksClient";
import { FlowScreens } from "@/components/marketing/ProductBento";

export const metadata: Metadata = {
  title: "How V19 works — the 10-agent council",
  description: "Detector → reasoner → simulator → policy → boundary → council → approver → verifier → auditor → improver. Preparation, review and execution are separate. Supported actions require their operation-specific checks.",
};

export default function HowItWorksPage() {
  return (
    <>
      <HowItWorksClient />
      <div className="relative z-10 mx-auto max-w-6xl px-6 pb-16 md:px-10"><FlowScreens /></div>
    </>
  );
}
