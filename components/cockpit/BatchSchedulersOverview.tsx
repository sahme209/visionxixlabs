'use client';
import { useEffect, useState } from 'react';
import { StatusDot } from './StatusDot';
import type { StatusTone } from '@/lib/cockpit/statusTone';

type Scheduler={provider:string;label:string;status:string;actionsEnabled:boolean;lastValidatedAt:string|null};
type Entry={id:string;at:string;providerLabel:string;jobId:string;action:'trigger'|'pause'|'resume';reason:string|null;actor:string|null;status:'requested'|'completed'|'failed'|'refused'|'unknown';runId:string|null};
const ACTION:Record<Entry['action'],string>={trigger:'Run now',pause:'Pause',resume:'Resume'};
const STATUS:Record<Entry['status'],string>={requested:'Requested',completed:'Done',failed:'Failed',refused:'Refused',unknown:'Outcome unknown'};
const TONE:Record<Entry['status'],StatusTone>={requested:'running',completed:'success',failed:'failed',refused:'idle',unknown:'attention'};

/** Read-only browser view; connecting schedulers and running jobs happen in the desktop app. */
export function BatchSchedulersOverview(){
 const [data,setData]=useState<{schedulers:Scheduler[];entries:Entry[]}|null>(null);
 const [error,setError]=useState(false);
 useEffect(()=>{const controller=new AbortController();
  fetch('/api/control/batch-schedulers',{credentials:'include',cache:'no-store',signal:controller.signal}).then(r=>r.json().then(b=>({ok:r.ok,b}))).then(({ok,b})=>{if(!ok||b?.ok!==true)throw Error('unverified');setData(b.data);}).catch(()=>{if(!controller.signal.aborted)setError(true);});
  return()=>controller.abort();},[]);
 if(error)return <p role="alert" className="mt-4 rounded-xl border border-white/10 p-4 text-sm text-zinc-300">Batch scheduler information could not be read. Refresh or check workspace access.</p>;
 if(!data)return <p role="status" className="cockpit-loading mt-4">Loading batch schedulers…</p>;
 const connected=data.schedulers.filter(s=>s.status==='active');
 return <div className="mt-6 space-y-4">
  <section aria-label="Batch schedulers" className="rounded-2xl bg-[#111111] p-4">
   <h2 className="text-base font-medium">Other schedulers</h2>
   <p className="mt-1 text-xs text-zinc-400">Connect them and run their jobs in the desktop app: Apps &amp; Skills → Batch schedulers, then Batches → Other schedulers.</p>
   <ul className="mt-4 divide-y divide-white/10">{data.schedulers.map(s=><li key={s.provider} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><span>{s.label}</span><span className="text-xs text-zinc-400">{s.status==='active'?(s.actionsEnabled?'Connected · actions allowed':'Connected · read-only'):'Not connected'}</span></li>)}</ul>
   {connected.length===0 && <p className="cockpit-empty-line pt-2">No scheduler besides Airflow is connected yet.</p>}
  </section>
  <section aria-label="Recent batch actions" className="rounded-2xl bg-[#111111] p-4">
   <h2 className="text-base font-medium">Recent actions</h2>
   <p className="mt-1 text-xs text-zinc-400">Each run, pause or resume is recorded with who asked and why before the scheduler is called.</p>
   {data.entries.length===0?<p className="cockpit-empty-line py-4">No batch actions yet.</p>:<ul className="mt-4 divide-y divide-white/10">{data.entries.map(e=><li key={e.id} className="py-2 text-sm"><div className="flex flex-wrap items-center gap-2"><StatusDot tone={TONE[e.status]} label={STATUS[e.status]}/><span>{ACTION[e.action]} · {e.providerLabel} · <span className="break-all">{e.jobId}</span></span>{e.runId && <span className="text-xs text-zinc-400">run {e.runId}</span>}</div><p className="mt-1 text-xs text-zinc-500">{new Date(e.at).toLocaleString()}{e.actor?` · ${e.actor}`:''}{e.reason?` · ${e.reason}`:''}</p></li>)}</ul>}
  </section>
 </div>;
}
