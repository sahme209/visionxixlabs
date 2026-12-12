import {useEffect,useRef,useState} from "react";
import type {ReturnTypeOfBotAiTask} from '../lib/useBotAiTask';
import { plainError } from "../lib/errorMessages";
import {AgentMessageContent} from "./AgentMessageContent";
const labels:Record<string,string>={queued:'Waiting to prepare',preparing:'Preparing saved instruction',dispatching:'Waiting for AI response',needs_input:'More information needed',completed:'Response saved',failed:'Stopped before dispatch',cancel_requested:'Cancellation requested',canceled:'Canceled before dispatch',outcome_unknown:'Outcome unconfirmed'};
export function BotAiTaskActivity({ai,taskId,onOpenTask,onNewTask}:{ai:ReturnTypeOfBotAiTask;taskId?:string;onOpenTask:(id:string,opener:HTMLButtonElement)=>void;onNewTask:(opener:HTMLButtonElement)=>void}){
 const associated=Boolean(ai.run&&ai.run.taskId===taskId);
 // "Check task" re-reads the run; say what it found even when nothing changed, so the press never looks ignored.
 const [checkedAt,setCheckedAt]=useState<Date|null>(null);
 const wasChecking=useRef(false);
 useEffect(()=>{if(wasChecking.current&&!ai.checking&&!ai.error)setCheckedAt(new Date());wasChecking.current=ai.checking},[ai.checking,ai.error]);
 const checkedLine=checkedAt&&ai.run?`Checked at ${checkedAt.toLocaleTimeString(undefined,{hour:"numeric",minute:"2-digit"})}: ${(labels[ai.run.status]??ai.run.status.replaceAll("_"," ")).toLowerCase()}.`:null;
 return <section aria-label="AI task response" className="space-y-3">
  {ai.sending&&<p role="status" className="text-sm text-zinc-400">Sending the saved instruction. Progress and results are kept with this task.</p>}
  {ai.run&&associated&&<article className="rounded-2xl border border-white/10 p-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-sm font-medium text-zinc-200">{labels[ai.run.status]}</h2><span className="text-xs text-zinc-500">Saved version {ai.run.taskVersion}</span></div>
   {ai.result?<><div className="mt-3 min-w-0 wrap-break-word text-sm leading-7 text-zinc-200"><AgentMessageContent text={ai.result.message}/></div><p className="mt-4 text-[12px] text-zinc-500">{new Date(ai.result.createdAt).toLocaleString()} · {ai.run.modelId} · No tools used</p></>:<p className="mt-3 text-xs leading-6 text-zinc-400">{ai.run.status==='outcome_unknown'?'The call may have been sent, but V19 could not confirm its answer. It will not be sent again; start another task for new work.':ai.run.status==='cancel_requested'?'The call may already be dispatched. Check the result; cancellation does not guarantee a refund.':ai.run.status==='failed'?'This attempt stopped before model dispatch. Your saved instruction is retained.':'Check this task to retrieve its current saved status and response.'}</p>}
  </article>}
  {ai.run&&!associated&&<p className="text-sm text-zinc-400">A response from another runbook is available. <button type="button" className="underline" onClick={event=>onOpenTask(ai.run!.taskId,event.currentTarget)}>Open associated task</button></p>}
  {checkedLine&&!ai.checking&&<p role="status" className="text-[12px] text-zinc-500">{checkedLine}</p>}
  {ai.error&&<p role="alert" className="text-sm leading-6 text-zinc-400">{plainError(ai.error)}</p>}
  <div className="flex flex-wrap gap-3">
   {/* An unconfirmed send on another runbook only needs keeping on record; then this runbook can send. */}
   {ai.run?.status==='outcome_unknown'&&ai.uncertain&&(associated
    ?<button type="button" className="btn-secondary" disabled={ai.checking||ai.sending} onClick={event=>{if(ai.acknowledgeUnknown())onNewTask(event.currentTarget)}}>Keep record and start another task</button>
    :<button type="button" className="btn-secondary" disabled={ai.checking||ai.sending} onClick={()=>void ai.acknowledgeUnknown()}>Keep record and send this runbook</button>)}
   {ai.canCheck&&<button type="button" className="btn-secondary" disabled={ai.checking} onClick={()=>void ai.check()}>{ai.checking?'Checking task…':'Check task'}</button>}
   {ai.canCancel&&<button type="button" className="btn-secondary" disabled={ai.checking} onClick={()=>void ai.cancel()}>Cancel task</button>}
  </div>
 </section>;
}
