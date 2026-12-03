import {CommitChecksLine} from './CommitChecksLine';
import {ReleaseDeploymentApproval} from './ReleaseDeploymentApproval';
import {ReleaseDeploymentExecution} from './ReleaseDeploymentExecution';
import {ReleaseWorkflowEvidence} from './ReleaseWorkflowEvidence';
import {ReleaseProviderMergeExecution} from './ReleaseProviderMergeExecution';
import {ReleaseProviderMergeApproval} from './ReleaseProviderMergeApproval';
import {ReleaseExecutionApproval} from './ReleaseExecutionApproval';
import {useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore} from 'react';
import {desktopClient} from '../lib/desktopClient';
import {isOperationPlanList,isOperationPlanMutation,isOperationPlanPreview,type OperationPlanList,type OperationPlanPreview,type ReleaseOperationPlanDto} from '../lib/releaseOperationPlanContract';
import type {ReleaseMergeTargets,ReleaseMergeMethod} from '../lib/releaseMergeContract';
const recovery='Saved release plans could not be confirmed. Reload saved plans and read a fresh preview.';
const controlledError=(message:unknown)=>message==='Update the release window before reading a new plan.'?message:recovery;
const statuses:Record<ReleaseOperationPlanDto['status'],string>={pending_review:'Pending independent review',reviewed:'Independently reviewed — separate execution approval required',rejected:'Rejected',stale:'Plan needs refreshing',cancelled:'Cancelled'};
const mergeMethods:Record<ReleaseMergeMethod,string>={merge:'Merge commit',squash:'Squash',rebase:'Rebase'};
function MergeActionSummary({plan}:{plan:ReleaseOperationPlanDto['plan']}){const pr=plan.pullRequest;return <div aria-label="Exact merge action" className="space-y-2"><dl className="grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[auto_1fr]"><dt className="text-zinc-500">Action</dt><dd className="text-zinc-200">Merge pull request #{pr.number}</dd><dt className="text-zinc-500">Repository</dt><dd className="wrap-break-word text-zinc-300">{pr.repositoryFullName}</dd><dt className="text-zinc-500">Branches</dt><dd className="wrap-break-word text-zinc-300">{pr.headRef} → {pr.baseRef}</dd><dt className="text-zinc-500">Method</dt><dd className="text-zinc-300">{mergeMethods[plan.method]}</dd><dt className="text-zinc-500">Source head to enforce</dt><dd className="break-all font-mono text-zinc-400">{pr.headSha}</dd><dt className="text-zinc-500">Observed target base</dt><dd className="break-all font-mono text-zinc-400">{pr.baseSha}</dd></dl><CommitChecksLine sha={pr.headSha}/><p className="text-xs leading-5 text-zinc-500">A merge must enforce this exact source head. The target branch may advance after this observation; the base is recorded evidence, not an atomic merge condition.</p></div>}
export function ReleaseOperationPlans({requestId,version,refreshEpoch=0}:{requestId:string;version:number;refreshEpoch?:number}){
 const revision=useSyncExternalStore(desktopClient.subscribeContext,desktopClient.getContextRevision,desktopClient.getContextRevision);
 const config=desktopClient.config;const generation=useRef({config,key:0});if(generation.current.config!==config)generation.current={config,key:generation.current.key+1};
 return <OperationPlansSession key={JSON.stringify([requestId,version,revision,generation.current.key])} requestId={requestId} version={version} refreshEpoch={refreshEpoch}/>;
}
function OperationPlansSession({requestId,version,refreshEpoch}:{requestId:string;version:number;refreshEpoch:number}){
 const config=useRef(desktopClient.config).current,context=useRef(desktopClient.getContextRevision()).current;
 const mounted=useRef(true);
 const flight=useRef<{controller:AbortController;kind:'history'|'preview'|'mutation'}|null>(null);
 const observedRefresh=useRef(refreshEpoch);
 const [list,setList]=useState<OperationPlanList>(),[busy,setBusy]=useState(false),[error,setError]=useState<string>(),[uncertain,setUncertain]=useState(false),[stale,setStale]=useState(false);
 const [targets,setTargets]=useState<ReleaseMergeTargets>(),[number,setNumber]=useState(''),[method,setMethod]=useState<ReleaseMergeMethod|''>(''),[preview,setPreview]=useState<OperationPlanPreview>();
 const [reviewPreview,setReviewPreview]=useState<{planId:string;version:number;preview:OperationPlanPreview}>();
 const owns=(controller:AbortController)=>mounted.current&&flight.current?.controller===controller&&!controller.signal.aborted&&desktopClient.config===config&&desktopClient.getContextRevision()===context;
 useEffect(()=>{mounted.current=true;const unsubscribe=desktopClient.subscribeContext(()=>{flight.current?.controller.abort();flight.current=null;setStale(true);setBusy(false);setPreview(undefined);setReviewPreview(undefined)});return()=>{mounted.current=false;flight.current?.controller.abort();flight.current=null;unsubscribe()}},[]);
 useLayoutEffect(()=>{
  if(observedRefresh.current===refreshEpoch)return;
  observedRefresh.current=refreshEpoch;
  setTargets(undefined);
  setNumber('');
  setMethod('');
  setPreview(undefined);
  setReviewPreview(undefined);
  // A directory refresh invalidates provider observations. Let saved-plan writes settle.
  if(flight.current?.kind==='preview'){
   const {controller}=flight.current;
   flight.current=null;
   controller.abort();
   setBusy(false);
  }
 },[refreshEpoch]);
 function begin(kind:'history'|'preview'|'mutation'){if(flight.current||stale)return null;const controller=new AbortController();flight.current={controller,kind};setBusy(true);setError(undefined);return controller}
 function finish(controller:AbortController){if(flight.current?.controller===controller){flight.current=null;if(mounted.current)setBusy(false)}}
 async function load(){const controller=begin('history');if(!controller)return;setPreview(undefined);setReviewPreview(undefined);setTargets(undefined);setNumber('');setMethod('');try{const result=await desktopClient.releaseOperationPlans(requestId,version,controller.signal);if(!owns(controller))return;if(result.ok&&isOperationPlanList(result.data,requestId,version)){setList(result.data);setUncertain(false)}else{setList(undefined);setError(!result.ok?controlledError(result.error):recovery)}}catch{if(owns(controller)){setList(undefined);setError(recovery)}}finally{finish(controller)}}
 async function loadTargets(){if(!list?.enabled||!list.canManage||uncertain)return;const controller=begin('preview');if(!controller)return;setPreview(undefined);setReviewPreview(undefined);setTargets(undefined);setNumber('');setMethod('');try{const result=await desktopClient.releaseOperationTargets(requestId,version,controller.signal);if(!owns(controller))return;if(result.ok)setTargets(result.data);else setError(controlledError(result.error))}catch{if(owns(controller))setError(recovery)}finally{finish(controller)}}
 async function read(row?:ReleaseOperationPlanDto){
  if(row&&row.requestVersion!==version){setError(recovery);setReviewPreview(undefined);return}
  const n=row?.plan.pullRequest.number??Number(number),m=row?.plan.method??method;
  if(!list?.enabled||!(row?row.canReview:list.canManage)||uncertain||!m||!row&&!targets?.targets.some(t=>t.number===n))return;
  const controller=begin('preview');if(!controller)return;setPreview(undefined);setReviewPreview(undefined);
  try{const result=await desktopClient.previewReleaseOperationPlan(requestId,version,n,m,controller.signal);if(!owns(controller))return;
   if(!result.ok||!isOperationPlanPreview(result.data,requestId,version,n,m)||Date.parse(result.data.expiresAt)<=Date.now()||row&&result.data.digest!==row.planDigest){setError(!result.ok?controlledError(result.error):recovery);return}
   if(row)setReviewPreview({planId:row.id,version:row.version,preview:result.data});else setPreview(result.data);
  }catch{if(owns(controller))setError(recovery)}finally{finish(controller)}
 }
 async function mutate(kind:'save'|'reviewed'|'rejected'|'cancel',row?:ReleaseOperationPlanDto){
  if(!list||uncertain||kind!=='cancel'&&(!list.enabled||!(kind==='save'?list.canManage:row?.canReview)))return;
  const fresh=kind==='save'?preview:reviewPreview&&row&&reviewPreview.planId===row.id&&reviewPreview.version===row.version?reviewPreview.preview:undefined;
  if(kind!=='save'&&(!row||(kind==='cancel'?!row.canCancel:!row.canReview||row.requestVersion!==version)))return;
  if(kind!=='cancel'&&(!fresh||Date.parse(fresh.expiresAt)<=Date.now())){setPreview(undefined);setReviewPreview(undefined);setError(recovery);return}
  const controller=begin('mutation');if(!controller)return;setPreview(undefined);setReviewPreview(undefined);setUncertain(true);
  try{const result=kind==='save'?await desktopClient.saveReleaseOperationPlan(requestId,{expectedVersion:version,previewToken:fresh!.previewToken},controller.signal):kind==='cancel'?await desktopClient.cancelReleaseOperationPlan(requestId,version,row!.id,{expectedPlanVersion:row!.version,clientRequestId:crypto.randomUUID()},controller.signal):await desktopClient.reviewReleaseOperationPlan(requestId,version,row!.id,{expectedPlanVersion:row!.version,previewToken:fresh!.previewToken,decision:kind,clientRequestId:crypto.randomUUID()},controller.signal);
   if(!owns(controller))return;if(result.ok&&isOperationPlanMutation(result.data,requestId,version,row?.id,kind==='cancel')&&(!row||result.data.plan.requestVersion===row.requestVersion)&&result.data.plan.planDigest===(row?.planDigest??fresh?.digest)){setList(previous=>previous?{...previous,plans:[result.data.plan,...previous.plans.filter(p=>p.id!==result.data.plan.id)].slice(0,5)}:previous);setUncertain(false)}else setError(!result.ok?controlledError(result.error):recovery);
  }catch{if(owns(controller))setError(recovery)}finally{finish(controller)}
 }
 if(stale)return <p className="mt-3 text-xs text-zinc-400">Workspace changed. Reopen this release to review saved plans.</p>;
 return <section aria-label="Saved operation plans" className="mt-4 space-y-3 border-t border-white/10 pt-4">
  <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-medium text-zinc-100">Saved operation plans</h3><button type="button" className="btn-secondary" disabled={busy} onClick={()=>void load()}>Load saved plans</button></div>
  <p className="text-xs leading-5 text-zinc-500">Save an exact pull-request snapshot and record an independent review. Advisory review does not authorize a merge.</p>
  <p className="text-xs leading-5 text-zinc-400">Saving or reviewing a plan does not authorize execution. Load its separate execution controls to check current access, approval and recovery requirements.</p>
  {busy&&<p role="status" className="text-xs text-zinc-400">Checking the selected plan…</p>}{error&&<p role="alert" className="text-xs text-zinc-300">{error}</p>}
  {uncertain&&<p className="text-xs text-zinc-400">Reload saved plans to confirm the stored outcome before another change.</p>}
  {list&&!list.enabled&&<p className="text-xs text-zinc-400">Saved plans are not enabled on this service yet.</p>}
  {list&&<>{list.plans.length===0&&<p className="text-xs text-zinc-500">No saved operation plans yet.</p>}{!list.canManage&&list.enabled&&<p className="text-xs text-zinc-400">Your access permits history and any eligible independent reviews shown below. Execution requires separate authority.</p>}
  {list.enabled&&list.canManage&&<><button type="button" className="btn-secondary" disabled={busy||uncertain} onClick={()=>void loadTargets()}>Load plan targets</button>{targets&&<div className="flex flex-wrap items-end gap-3"><label className="grid gap-1">Pull request<select aria-label="Operation pull request" className="rounded-sm border border-white/15 bg-zinc-900 px-2 py-1.5" disabled={busy||uncertain} value={number} onChange={e=>{setNumber(e.target.value);setPreview(undefined);setReviewPreview(undefined)}}><option value="">Choose a pull request</option>{targets.targets.map(t=><option key={t.number} value={t.number}>#{t.number} · {targets.repositoryFullName}</option>)}</select></label><label className="grid gap-1">Method<select aria-label="Operation merge method" className="rounded-sm border border-white/15 bg-zinc-900 px-2 py-1.5" disabled={busy||uncertain} value={method} onChange={e=>{setMethod(['merge','squash','rebase'].includes(e.target.value)?e.target.value as ReleaseMergeMethod:'');setPreview(undefined);setReviewPreview(undefined)}}><option value="">Choose a method</option><option value="merge">Merge commit</option><option value="squash">Squash</option><option value="rebase">Rebase</option></select></label><button type="button" className="btn-secondary" disabled={busy||uncertain||!number||!method} onClick={()=>void read()}>Read current plan</button></div>}
  {preview&&<article className="space-y-2 rounded-lg border border-white/10 p-3"><MergeActionSummary plan={preview.plan}/><p className="text-zinc-500">Preview expires {new Date(preview.expiresAt).toLocaleString()}</p><button type="button" className="btn-secondary" disabled={busy||uncertain} onClick={()=>void mutate('save')}>Save exact plan</button></article>}</>}
  <div className="space-y-3">{list.plans.map(row=><article key={row.id} aria-label={`Stored operation plan ${row.id}`} className="space-y-3 rounded-lg border border-white/10 p-3"><h4 className="font-medium text-zinc-200">{statuses[row.status]}</h4><MergeActionSummary plan={row.plan}/><p className="text-zinc-500">Plan version {row.version}</p><p className="break-all text-zinc-500">Plan digest {row.planDigest}</p><p className="text-zinc-500">Release version {row.requestVersion} · deadline {new Date(row.deadlineAt).toLocaleString()}</p>
   <div className="flex flex-wrap gap-2">{list.enabled&&row.canReview&&row.requestVersion===version&&<><button type="button" className="btn-secondary" disabled={busy||uncertain} onClick={()=>void read(row)}>Read fresh review preview</button><button type="button" className="btn-secondary" disabled={busy||uncertain||reviewPreview?.planId!==row.id||reviewPreview.version!==row.version} onClick={()=>void mutate('reviewed',row)}>Record independent review</button><button type="button" className="btn-secondary" disabled={busy||uncertain||reviewPreview?.planId!==row.id||reviewPreview.version!==row.version} onClick={()=>void mutate('rejected',row)}>Reject plan</button></>}{row.canCancel&&<button type="button" className="btn-secondary" disabled={busy||uncertain} onClick={()=>void mutate('cancel',row)}>Cancel saved plan</button>}</div>
   {reviewPreview?.planId===row.id&&<p className="text-zinc-400">Fresh source matches this saved digest. Reviewing it does not give permission to run it.</p>}
   {['reviewed','stale'].includes(row.status)&&row.version===1&&<><ReleaseExecutionApproval key={`simulation:${row.id}:${row.version}:${row.planDigest}`} requestId={requestId} planId={row.id} planDigest={row.planDigest} historyVersion={row.requestVersion===version?version:undefined}/><ReleaseProviderMergeApproval key={`provider:${row.id}:${row.version}:${row.planDigest}`} requestId={requestId} planId={row.id} planDigest={row.planDigest} plan={row.plan} showHistory={row.requestVersion===version}/><ReleaseProviderMergeExecution key={`outcome:${row.id}:${row.version}:${row.planDigest}`} requestId={requestId} planId={row.id} plan={row.plan} historyDigest={row.requestVersion===version?row.planDigest:undefined}/></>}
   <ReleaseDeploymentApproval key={`deployment-review:${row.id}:${row.version}:${row.planDigest}`} requestId={requestId} planId={row.id}/><ReleaseDeploymentExecution key={`deployment:${row.id}:${row.version}:${row.planDigest}`} requestId={requestId} planId={row.id} history={row.requestVersion===version?{version,digest:row.planDigest}:undefined}/><ReleaseWorkflowEvidence key={`workflow:${row.id}:${row.version}:${row.planDigest}`} requestId={requestId} planId={row.id} planDigest={row.planDigest}/>
   <details><summary className="cursor-pointer text-zinc-400">Plan history</summary><ol className="mt-2 space-y-1 text-zinc-500">{row.history.map(event=><li key={event.sequence}>{event.type} · {event.actorKind.replaceAll('_',' ')} · {new Date(event.at).toLocaleString()}</li>)}</ol></details>
  </article>)}</div>{list.truncated&&<p className="text-xs text-zinc-500">Showing the latest five saved plans.</p>}</>}
 </section>;
}
