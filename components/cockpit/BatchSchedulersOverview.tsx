'use client';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { StatusDot } from './StatusDot';
import type { StatusTone } from '@/lib/cockpit/statusTone';

type Scheduler={provider:string;label:string;status:string;actionsEnabled:boolean;pageOnFailure?:boolean;lastValidatedAt:string|null};
type Entry={id:string;at:string;providerLabel:string;jobId:string;action:'trigger'|'pause'|'resume'|'cancel';reason:string|null;actor:string|null;status:'requested'|'completed'|'failed'|'refused'|'unknown';runId:string|null};
const ACTION:Record<Entry['action'],string>={trigger:'Run now',pause:'Pause',resume:'Resume',cancel:'Stop run'};
const STATUS:Record<Entry['status'],string>={requested:'Requested',completed:'Done',failed:'Failed',refused:'Refused',unknown:'Outcome unknown'};
const TONE:Record<Entry['status'],StatusTone>={requested:'running',completed:'success',failed:'failed',refused:'idle',unknown:'attention'};
const REFRESH_MS=60_000;
/** Needs a person: the scheduler failed it or V19 couldn't confirm what happened. */
const needsLook=(e:Entry)=>e.status==='unknown'||e.status==='failed';

export function ago(iso:string,now=Date.now()):string{
 const s=Math.max(0,Math.round((now-Date.parse(iso))/1000));
 if(!Number.isFinite(s))return '—';
 if(s<45)return 'just now';
 if(s<3600)return `${Math.round(s/60)} min ago`;
 if(s<86_400)return `${Math.round(s/3600)} h ago`;
 return `${Math.round(s/86_400)} d ago`;
}

function Row({e,now}:{e:Entry;now:number}){
 return <li className="py-2 text-sm"><div className="flex flex-wrap items-center gap-2"><StatusDot tone={TONE[e.status]} label={STATUS[e.status]}/><span>{ACTION[e.action]} · {e.providerLabel} · <span className="break-all">{e.jobId}</span></span>{e.runId && <span className="text-xs text-zinc-400">run {e.runId}</span>}</div>
  <p className="mt-1 text-xs text-zinc-500"><time dateTime={e.at} title={new Date(e.at).toLocaleString()}>{ago(e.at,now)}</time>{e.actor?` · ${e.actor}`:''}{e.reason?` · “${e.reason}”`:''}</p>
  {e.status==='unknown' && <p className="mt-1 text-xs text-zinc-400">Check the job in the scheduler before anyone tries again; V19 sent the request but couldn’t confirm the result.</p>}
 </li>;
}

/** Read-only browser view; connecting schedulers and running jobs happen in the desktop app. */
export function BatchSchedulersOverview(){
 const [data,setData]=useState<{schedulers:Scheduler[];entries:Entry[]}|null>(null);
 const [error,setError]=useState(false);
 const [updatedAt,setUpdatedAt]=useState<number|null>(null);
 const [now,setNow]=useState(()=>Date.now());
 const load=useCallback((signal?:AbortSignal)=>fetch('/api/control/batch-schedulers',{credentials:'include',cache:'no-store',signal}).then(r=>r.json().then(b=>({ok:r.ok,b}))).then(({ok,b})=>{if(!ok||b?.ok!==true)throw Error('unverified');setData(b.data);setError(false);setUpdatedAt(Date.now());setNow(Date.now());}).catch(()=>{if(!signal?.aborted)setError(true);}),[]);
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);
  // Live while open: re-read every minute when the tab is visible; "x min ago" stays honest in between.
  const refresh=window.setInterval(()=>{if(document.visibilityState==='visible')void load(controller.signal);},REFRESH_MS);
  const tick=window.setInterval(()=>setNow(Date.now()),15_000);
  return()=>{controller.abort();window.clearInterval(refresh);window.clearInterval(tick);};},[load]);
 const look=useMemo(()=>data?.entries.filter(needsLook)??[],[data]);
 const rest=useMemo(()=>data?.entries.filter(e=>!needsLook(e))??[],[data]);
 if(error&&!data)return <p role="alert" className="mt-4 rounded-xl border border-white/10 p-4 text-sm text-zinc-300">Batch scheduler information could not be read. Refresh or check workspace access.</p>;
 if(!data)return <p role="status" className="cockpit-loading mt-4">Loading batch schedulers…</p>;
 const connected=data.schedulers.filter(s=>s.status==='active');
 return <div className="mt-6 space-y-4">
  <p className="text-xs text-zinc-500" aria-live="polite">{error?'Couldn’t refresh just now; showing what was read ':'Updated '}{updatedAt?ago(new Date(updatedAt).toISOString(),now):''} · refreshes every minute</p>
  {look.length>0 && <section aria-label="Batch actions that need a look" className="cockpit-card border-rose-400/25">
   <h2 className="text-base font-medium">Needs a look ({look.length})</h2>
   <p className="mt-1 text-xs text-zinc-400">Actions the scheduler failed, or whose outcome V19 couldn’t confirm. Open the job in the desktop app (Batches → Other schedulers) to see its runs.</p>
   <ul className="mt-3 divide-y divide-white/10">{look.map(e=><Row key={e.id} e={e} now={now}/>)}</ul>
  </section>}
  <section aria-label="Batch schedulers" className="cockpit-card">
   <h2 className="text-base font-medium">Other schedulers{connected.length>0?` · ${connected.length} connected`:''}</h2>
   <p className="mt-1 text-xs text-zinc-400">Connect them and run their jobs in the desktop app: Apps &amp; Skills → Batch schedulers, then Batches → Other schedulers, where failing jobs come first.</p>
   <ul className="mt-4 flex flex-wrap gap-2">{data.schedulers.slice().sort((a,b)=>Number(b.status==='active')-Number(a.status==='active')).map(s=><li key={s.provider} className={`rounded-full border px-3 py-1 text-xs ${s.status==='active'?'border-white/20 text-zinc-200':'border-white/10 text-zinc-500'}`}>{s.label} · {s.status==='active'?(s.actionsEnabled?'actions allowed':'read-only')+(s.pageOnFailure?' · pages On-call':''):'not connected'}</li>)}</ul>
   {connected.length===0 && <p className="cockpit-empty-line pt-3">No scheduler besides Airflow is connected yet.</p>}
  </section>
  <section aria-label="Recent batch actions" className="cockpit-card">
   <h2 className="text-base font-medium">Recent actions</h2>
   <p className="mt-1 text-xs text-zinc-400">Each run, pause or resume is recorded with who asked and why before the scheduler is called.</p>
   {data.entries.length===0?<p className="cockpit-empty-line py-4">No batch actions yet.</p>:rest.length===0?<p className="cockpit-empty-line py-4">Every recent action is listed under Needs a look.</p>:<ul className="mt-4 divide-y divide-white/10">{rest.map(e=><Row key={e.id} e={e} now={now}/>)}</ul>}
  </section>
 </div>;
}
