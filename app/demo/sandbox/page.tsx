import type { Metadata } from "next";
import Link from "next/link";
import { Navigation } from "@/components/Navigation";
import { Footer } from "@/components/Footer";
import { SandboxClient } from "./SandboxClient";

export const metadata: Metadata = {
  title: "Try V19 in a sandbox · V19",
  description: "Deploy, approve, roll back and freeze in a fake V19 workspace that runs in your browser. No sign-up, no cloud access.",
};

export default function SandboxPage() {
  return (
    <div className="axiom-canvas min-h-screen text-zinc-100">
      <Navigation />
      <main className="mx-auto max-w-[1280px] px-5 pb-20 pt-28 sm:px-8 lg:px-10">
        <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-zinc-400">Sandbox · no sign-up</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-[-0.035em] sm:text-5xl">Try deploy, approve and roll back.</h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-7 text-zinc-400">
          A fake workspace with three services. Everything runs in your browser: no account, no cloud, nothing is sent anywhere.
          It follows V19&apos;s main release rules in simplified form; the real product adds checks, tickets, rollout rings and audit evidence.
          New here? <Link href="/demo/first-deploy" className="text-zinc-200 underline underline-offset-4">Take the two-minute guided version</Link>.
        </p>
        <SandboxClient />
      </main>
      <Footer />
    </div>
  );
}
