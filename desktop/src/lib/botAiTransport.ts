import type {SavedBotTaskResult} from "../../../lib/axiom/bot/savedTaskContract";
interface Context {getConfig:()=>{apiBase:string;sessionToken?:string};getRevision:()=>number;subscribe:(fn:()=>void)=>()=>void}
const messages:Record<string,string>={
 bot_ai_evidence_context_unavailable:"Saved evidence cannot be included on this service yet. Clear it to send the task without evidence.",
 bot_ai_evidence_access_required:"Read access changed. Review the GitHub connection or clear the selected evidence.",
 bot_ai_evidence_changed_reload:"The selected evidence changed. Read fresh evidence and select it again.",
 bot_ai_permission_changed:"Your AI access or model permission changed. Review settings; your draft is retained.",
 bot_ai_changed_reload:"This AI task changed. Check its current status before another action.",
 desktop_session_required:"A current paired workspace session is required. Your draft is retained.",
 bot_ai_input_invalid:"Save the task and review the AI task scope before continuing.",
 bot_ai_rate_limited:"Too many AI task requests. Wait briefly, then check the existing AI task.",
 bot_ai_execution_disabled:"AI tasks are not enabled for this service yet.",
 bot_ai_credits_needed:"This workspace has no AI credit left, so nothing was sent. Add credit in Usage & billing, then send again.",
 bot_ai_credit_check_unavailable:"V19 could not read this workspace's AI credit, so nothing was sent. Try again in a moment.",
 bot_ai_lane_unsupported:"Runbook sends need V19's hosted AI, which this installation does not use. Nothing was sent.",
};
/** Dedicated paired transport: no cookie fallback, complete-body deadline or stale-context success. */
export async function botAiRequest<T>(context:Context,method:"GET"|"POST"|"DELETE",path:string,body:unknown,validate:(value:unknown)=>value is T,signal?:AbortSignal):Promise<SavedBotTaskResult<T>> {
 const config=context.getConfig(),revision=context.getRevision(),base=config.apiBase,token=config.sessionToken;
 const failure=(errorCode:string,outcomeUnconfirmed=false):SavedBotTaskResult<T>=>({ok:false,errorCode,outcomeUnconfirmed,error:messages[errorCode]??(outcomeUnconfirmed?"The AI task outcome is unconfirmed. Check the same AI task before creating another.":"AI tasks are unavailable. Your task is retained; retry when the service is available.")});
 if(!token?.startsWith("axm.desk."))return failure("desktop_session_required");
 if(!/^\/api\/desktop\/bot\/ai-tasks(?:\/botai_[a-f0-9]{64})?(?:\?(?:clientRequestId=[a-f0-9-]{36}|taskId=bot_[a-f0-9]{64}))?$/.test(path))return failure("bot_ai_input_invalid");
 if(signal?.aborted)return failure("bot_ai_context_changed");
 const controller=new AbortController();let reason:string|undefined;let dispatched=false;let status:number|undefined;let response:Response|undefined;let activeReader:ReadableStreamDefaultReader<Uint8Array>|undefined;let timer:ReturnType<typeof setTimeout>|undefined;let rejectStop!:(error:Error)=>void;
 const stopped=new Promise<never>((_,reject)=>{rejectStop=reject});
 const cancelResponse=(res:Response)=>{try{void res.body?.cancel().catch(()=>{})}catch{/* Locked or already consumed. */}};
 const cancelReader=()=>{try{void activeReader?.cancel().catch(()=>{})}catch{/* Reader already released. */}};
 const stop=(code:string)=>{if(reason)return;reason=code;rejectStop(new Error(code));controller.abort();cancelReader();if(response&&!activeReader)cancelResponse(response)};
 const unwatch=context.subscribe(()=>stop("bot_ai_context_changed"));const abort=()=>stop("bot_ai_context_changed");signal?.addEventListener("abort",abort,{once:true});
 const owns=()=>context.getConfig()===config&&context.getConfig().apiBase===base&&context.getConfig().sessionToken===token&&context.getRevision()===revision&&!signal?.aborted;
 timer=setTimeout(()=>stop("bot_ai_timeout"),method==="POST"?75000:25000);
 try{
  const operation=(async()=>{
   dispatched=true;const res=await fetch(`${base}${path}`,{method,credentials:"omit",redirect:"error",headers:{Authorization:`Bearer ${token}`,...(method!=="GET"?{"Content-Type":"application/json"}:{})},...(method!=="GET"?{body:JSON.stringify(body)}:{}),signal:controller.signal});response=res;status=res.status;
   if(controller.signal.aborted||!owns()){cancelResponse(res);throw new Error("stale_bot_ai_response")}
   const declared=res.headers.get("content-length");if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>262144))throw new Error("bot_ai_response_too_large");
   if(!res.body)throw new Error("bot_ai_response_invalid");const reader=res.body.getReader();activeReader=reader;const chunks:Uint8Array[]=[];let size=0;
   try{while(true){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>262144)throw new Error("bot_ai_response_too_large");chunks.push(part.value)}}finally{void reader.cancel().catch(()=>{});reader.releaseLock();if(activeReader===reader)activeReader=undefined}
   const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
   const payload:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
   if(controller.signal.aborted||!owns())return failure("bot_ai_context_changed",method!=="GET");
   if(!payload||typeof payload!=="object"||Array.isArray(payload))throw new Error("bot_ai_response_invalid");
   const envelope=payload as {ok?:unknown;data?:unknown;error?:unknown};
   if(res.ok&&envelope.ok===true&&validate(envelope.data))return {ok:true as const,data:envelope.data};
   const errorCode=typeof envelope.error==="string"&&Object.prototype.hasOwnProperty.call(messages,envelope.error)?envelope.error:"bot_ai_service_unavailable";
   if(res.ok)throw new Error("bot_ai_response_invalid");return failure(errorCode,method!=="GET"&&res.status>=500&&errorCode!=="bot_ai_evidence_context_unavailable");
  })();
  return await Promise.race([operation,stopped]);
 }catch{return failure(reason??"bot_ai_service_unavailable",method!=="GET"&&dispatched&&(status===undefined||status>=500||status<400))}
 finally{clearTimeout(timer);unwatch();signal?.removeEventListener("abort",abort);controller.abort();cancelReader();if(response&&!activeReader)cancelResponse(response)}
}
