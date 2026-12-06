import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { currentContext } from '@/lib/auth/currentContext';
import { AirflowConsole } from '@/components/cockpit/AirflowConsole';
import { SectionTabs } from '@/components/cockpit/SectionTabs';
import { V19BatchCockpit } from '@/components/cockpit/V19BatchCockpit';
export const metadata: Metadata = { title: 'Batches · V19' };
export const dynamic='force-dynamic';
export default async function AirflowPage({searchParams}:{searchParams?:Promise<{tab?:string}>}={}){
 const {tab}=(await searchParams)??{};
 const context=await currentContext();
  if (context.isAuthenticated && !context.organizationId) redirect("/control/workspaces");
 if(!context.isAuthenticated || !context.userId || !context.organizationId)redirect('/auth/signin?callbackUrl=%2Fcontrol%2Fairflow');
 if(!context.roles.length)return <p role="alert">A current workspace membership is required to view Batches.</p>;
 return <div><h1>Batches</h1><p className="mt-1 text-[13px] leading-5 text-zinc-400">Run and monitor Airflow DAGs and governed automations, or let V19 run batch flows itself on your own server. Other schedulers connect in the desktop app under Apps &amp; Skills.</p><div className="mt-4"><SectionTabs label="Batches sections" initialId={tab==="v19"?"v19":"airflow"} items={[{id:"airflow",label:"Airflow",content:<AirflowConsole/>},{id:"v19",label:"Run on V19",content:<V19BatchCockpit/>}]}/></div></div>;
}
