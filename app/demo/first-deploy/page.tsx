import type { Metadata } from "next";
import Link from "next/link";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { GuidedFirstDeploy } from "./GuidedFirstDeploy";

export const metadata: Metadata = {
  title: "See V19 govern a release: three guided scenarios · V19",
  description: "Three guided sample scenarios: an approved release with a refused self-approval, a bad release that rolls itself back, and a change freeze. Each ends with a tamper-evident receipt and an auditor evidence map. Runs in your browser; no sign-up.",
};

export default function GuidedFirstDeployPage() {
  return (
    <div className="axiom-canvas min-h-screen text-zinc-100">
      <Navigation />
      <main className="mx-auto max-w-[1280px] px-5 pb-20 pt-28 sm:px-8 lg:px-10">
        <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">Guided · three scenarios · no sign-up</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Your first governed deploy.</h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-7 text-zinc-400">
          An approved release, a bad release caught by its health check, and a change freeze, each with a sample service and two sample people. Every run ends with a hash-chained receipt you can tamper with and watch verification catch. It runs in your browser and nothing is sent anywhere; the same walkthrough is on Overview once you sign up.
          Prefer to explore freely? <Link href="/demo/sandbox" className="text-zinc-200 underline underline-offset-4">Open the sandbox</Link>.
        </p>
        <div className="mt-10"><GuidedFirstDeploy /></div>
      </main>
      <Footer />
    </div>
  );
}
