import {useEffect,useRef,useState} from 'react';
import {RecordedReleaseEvents} from './RecordedReleaseEvents';
import type {ProviderMergeDto} from '../../../lib/tauri/releaseProviderMergeContract';
import {desktopClient} from '../lib/desktopClient';
import type {ProviderMergeExecutionState} from '../../../lib/tauri/releaseProviderMergeExecutionContract';
import type {ReleaseOperationPlan} from '../lib/releaseOperationPlanContract';
export const providerMergeEventLabels: Record<ProviderMergeDto['state'], string> = {
 prepared: 'Merge prepared',
 dispatching: 'Merge attempt started',
 confirmed: 'Merge confirmed',
 unknown: 'Merge outcome unconfirmed',
 refused: 'Merge request refused',
 cancelled: 'Prepared merge cancelled',
};
export function ReleaseProviderMergeExecution({requestId,planId,plan,historyDigest}:{requestId:string;planId:string;plan:ReleaseOperationPlan;historyDigest?:string}){
 const owner=useRef({config:desktopClient.config,revision:desktopClient.getContextRevision()}).current,flight=useRef<AbortController|null>(null),mounted=useRef(true);
 const[state,setState]=useState<ProviderMergeExecutionState>(),[busy,setBusy]=useState(false),[hold,setHold]=useState(false),[error,setError]=useState(false),[reviewed,setReviewed]=useState(false),[stale,setStale]=useState(false);
 useEffect(()=>{mounted.current=true;const off=desktopClient.subscribeContext(()=>{flight.current?.abort();setState(undefined);setReviewed(false);setStale(true)});return()=>{mounted.current=false;flight.current?.abort();off()}},[]);
 async function run(action?:'prepare'|'execute'|'cancel'|'recover'){
  const op=state?.operation;
  if(flight.current||stale||action&&hold||action==='prepare'&&(!state?.available||op)||action==='execute'&&(!state?.available||!reviewed||op?.state!=='prepared'||op.version!==0)||action==='cancel'&&(op?.state!=='prepared'||op.version!==0)||action==='recover'&&(!op||!['dispatching','unknown'].includes(op.state)))return;
  const c=new AbortController();flight.current=c;setBusy(true);setError(false);setReviewed(false);if(action)setHold(true);
  const owns=()=>mounted.current&&!c.signal.aborted&&flight.current===c&&desktopClient.config===owner.config&&desktopClient.getContextRevision()===owner.revision;
  try{const r=action==='recover'?await desktopClient.recoverProviderMergeOperation(requestId,planId,op!.version,c.signal):action?await desktopClient.mutateProviderMergeExecution(requestId,planId,{action,expectedVersion:0,clientRequestId:crypto.randomUUID()},c.signal):await desktopClient.providerMergeExecution(requestId,planId,c.signal);if(!owns())return;if(r.ok){if(action==='recover'){setState(undefined);setHold(true)}else{setState(r.data as ProviderMergeExecutionState);setHold(false)}}else{setError(true);setState(undefined)}}catch{if(owns()){setError(true);setState(undefined)}}finally{if(flight.current===c){flight.current=null;if(mounted.current)setBusy(false)}}
 }
 const op=state?.operation;
 return <section aria-label="Provider merge execution" className="space-y-3 border-t border-white/10 pt-3"><h5 className="font-medium text-zinc-200">Run the reviewed merge</h5><p className="text-xs text-zinc-500">Independent provider approval is required separately. Preparing does not send a merge request.</p>{stale?<p>Workspace changed. Reopen this release.</p>:<><button type="button" className="btn-secondary" disabled={busy} onClick={()=>void run()}>Load merge execution</button>{busy&&<p role="status" className="craft-loading">Checking merge execution…</p>}{(error||hold)&&<p role="alert">Load merge execution to confirm the saved outcome before another action.</p>}{state&&<>{!state.available&&<p className="text-xs text-zinc-400">Provider merge execution is unavailable for this service or current access. Saved records remain readable.</p>}{op?<><p className="text-xs text-zinc-300">{op.state==='unknown'||op.state==='dispatching'?'Merge outcome unconfirmed. Do not send another merge request.':`Saved merge: ${op.state}`}</p><p className="text-xs text-zinc-500">Provider request attempts: {op.attemptCount} of 1</p>{['dispatching','unknown'].includes(op.state)&&<button type="button" className="btn-secondary" disabled={busy||hold} onClick={()=>void run('recover')}>Recover saved merge record</button>}{op.receipt&&<p className="break-all text-xs">Confirmed merged commit: {op.receipt.mergeSha}</p>}{op.state==='prepared'&&<>{state.available&&<><div className="space-y-2 rounded-sm border border-white/10 p-3 text-xs"><p>{plan.pullRequest.repositoryFullName} #{plan.pullRequest.number} · {plan.method}</p><p className="break-all">Required head: {plan.pullRequest.headSha}</p><p className="break-all">Observed base: {plan.pullRequest.baseSha}</p><label className="flex items-start gap-2"><input type="checkbox" aria-label="Confirm exact merge execution" checked={reviewed} disabled={busy||hold} onChange={e=>setReviewed(e.target.checked)}/><span>I want to merge this exact source head. The target branch may advance; the observed base is not an atomic merge condition.</span></label></div><button type="button" className="btn-primary" disabled={busy||hold||!reviewed} onClick={()=>void run('execute')}>Execute reviewed merge</button></>}<button type="button" className="btn-secondary" disabled={busy||hold} onClick={()=>void run('cancel')}>Cancel prepared merge</button></>}</>:state.available?<button type="button" className="btn-secondary" disabled={busy||hold} onClick={()=>void run('prepare')}>Prepare provider merge</button>:<p className="text-xs text-zinc-500">No provider merge is saved.</p>}</>}</>}{!stale && !busy && !hold && historyDigest && <RecordedReleaseEvents subject="provider merge" labels={providerMergeEventLabels}
  read={signal => desktopClient.providerMergeHistory(requestId, plan.requestVersion, planId, historyDigest, signal)} />}
 </section>;
}
