import { BatchSchedulersOverview } from '@/components/cockpit/BatchSchedulersOverview';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentContext } from '@/lib/auth/currentContext';
import { AirflowConsole } from '@/components/cockpit/AirflowConsole';
import { SectionTabs } from '@/components/cockpit/SectionTabs';
import Link from 'next/link';
export const metadata: Metadata = { title: 'Airflow & schedulers · V19' };
export const dynamic='force-dynamic';
export default async function AirflowPage({searchParams}:{searchParams?:Promise<{tab?:string}>}){
 const {tab}=(await searchParams)??{};
 const context=await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
 if(!context.isAuthenticated || !context.userId || !context.organizationId)redirect('/auth/signin?callbackUrl=%2Fcontrol%2Fairflow');
 if(tab==="v19")redirect('/control/batch');
 if(!context.roles.length)return <p role="alert">A current workspace membership is required to view Airflow &amp; schedulers.</p>;
 return <div><h1>Airflow &amp; schedulers</h1><p className="mt-1 text-[13px] leading-5 text-zinc-400">Run and monitor Airflow DAGs and governed automations. Batch flows that V19 runs itself on your own server have their own page, <Link href="/control/batch" className="underline underline-offset-2">Batch flows</Link>. Control-M, Databricks, Kubernetes CronJobs, Prefect, Dagster and Argo Workflows connect in the desktop app under Apps &amp; Skills → Batch schedulers.</p><div className="mt-4"><SectionTabs label="Airflow and schedulers sections" initialId={tab==="schedulers"?tab:"airflow"} items={[{id:"airflow",label:"Airflow",content:<AirflowConsole/>},{id:"schedulers",label:"Other schedulers",content:<BatchSchedulersOverview/>}]}/></div></div>;
}
