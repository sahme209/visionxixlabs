import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { founderContext } from "@/lib/founder/founderAccess";
import { FounderShell } from "@/components/founder/FounderShell";

export const metadata: Metadata = { title: "Founder console · V19", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/** Private founder console. Anyone who is not the founder gets an ordinary 404, so the path reveals nothing. */
export default async function FounderLayout({ children }: { children: React.ReactNode }) {
  const founder = await founderContext();
  if (!founder) notFound();
  return <FounderShell email={founder.email}>{children}</FounderShell>;
}
