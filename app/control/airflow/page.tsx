import { BatchSchedulersOverview } from '@/components/cockpit/BatchSchedulersOverview';
import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentContext } from '@/lib/auth/currentContext';
import { AirflowConsole } from '@/components/cockpit/AirflowConsole';
export const metadata: Metadata = { title: 'Batches · V19' };
export const dynamic='force-dynamic';
export default async function AirflowPage(){
 const context=await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
 if(!context.isAuthenticated || !context.userId || !context.organizationId)redirect('/auth/signin?callbackUrl=%2Fcontrol%2Fairflow');
 if(!context.roles.length)return <p role="alert">A current workspace membership is required to view Batches.</p>;
 return <div><h1>Batches</h1><p className="mt-1 text-[13px] leading-5 text-zinc-400">Run and monitor Airflow DAGs, task state and governed automations across your workspace. Control-M, Databricks, Kubernetes CronJobs, Prefect, Dagster and Argo Workflows connect in the desktop app under Apps &amp; Skills → Batch schedulers, and you run, pause and resume their jobs from Batches → Schedulers there.</p><AirflowConsole/><BatchSchedulersOverview/></div>;
}
