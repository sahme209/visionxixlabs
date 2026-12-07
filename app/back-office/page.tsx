import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { backOfficeAccess } from "@/lib/backOffice/backOfficeGate.server";
import { BackOfficeLock } from "@/components/backOffice/BackOfficeLock";

export const metadata: Metadata = { title: "Back office · V19", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Back office → Passkeys. Hidden (404) unless reached through the private entrance by an owner. */
export default async function BackOfficePage() {
  const access = await backOfficeAccess("page:/back-office");
  if (!access.ok) {
    if (access.reason === "sign_in") redirect("/auth/signin?callbackUrl=%2Fback-office");
    if (access.reason === "step_up") return <BackOfficeLock mode="unlock" />;
    notFound();
  }
  return (
    <div className="min-h-screen bg-[#09090b]">
      <nav className="mx-auto flex max-w-md gap-4 px-5 pt-8 text-sm text-zinc-400">
        <Link href="/founder" className="hover:text-white">Founder console</Link>
        <Link href="/admin/leads" className="hover:text-white">Admin</Link>
      </nav>
      <BackOfficeLock mode="manage" />
    </div>
  );
}
