import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { backOfficeAccess } from "@/lib/backOffice/backOfficeGate.server";
import { BackOfficeLock } from "@/components/backOffice/BackOfficeLock";
import { FounderShell } from "@/components/founder/FounderShell";

export const metadata: Metadata = { title: "Founder console · V19", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * Private founder console. Anyone who is not the founder gets an ordinary 404, so the path reveals
 * nothing; the founder unlocks it with a passkey (lib/backOffice).
 */
export default async function FounderLayout({ children }: { children: React.ReactNode }) {
  const access = await backOfficeAccess("page:/founder");
  if (!access.ok) {
    if (access.reason === "sign_in") redirect("/auth/signin?callbackUrl=%2Ffounder");
    if (access.reason === "step_up") return <div className="min-h-screen bg-[#09090b]"><BackOfficeLock mode="unlock" /></div>;
    notFound();
  }
  return <FounderShell email={access.email}>{children}</FounderShell>;
}
