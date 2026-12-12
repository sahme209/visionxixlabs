import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { currentContext } from "@/lib/auth/currentContext";
import { V19BatchCockpit } from "@/components/cockpit/V19BatchCockpit";

export const metadata: Metadata = { title: "Batch flows · V19" };
export const dynamic = "force-dynamic";

/** V19 Batch: V19's own governed batch flows, on your V19 Hosting servers. Airflow and other schedulers have their own page (Airflow & schedulers). */
export default async function BatchPage() {
  const context = await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
  if (!context.isAuthenticated || !context.userId || !context.organizationId) redirect("/auth/signin?callbackUrl=%2Fcontrol%2Fbatch");
  if (!context.roles.length) return <p role="alert">A current workspace membership is required to view Batch flows.</p>;
  return <div>
    <h1>Batch flows</h1>
    <p className="mt-1 max-w-2xl text-[13px] leading-5 text-zinc-400">Scheduled flows that V19 runs itself on your <Link href="/control/hosting" className="underline underline-offset-2">V19 Hosting</Link> servers. Every change is approved by someone else, a failed or late run pages <Link href="/control/on-call" className="underline underline-offset-2">On-call</Link>, and each run is sealed as evidence. Airflow and other schedulers are under <Link href="/control/airflow" className="underline underline-offset-2">Airflow &amp; schedulers</Link>.</p>
    <div className="mt-4"><V19BatchCockpit /></div>
  </div>;
}
