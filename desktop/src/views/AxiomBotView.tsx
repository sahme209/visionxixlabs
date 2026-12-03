import {useState,useSyncExternalStore} from 'react';
import '../styles/saved-tasks-studio.css';
import type {AxiomBotDraft} from '../components/AxiomBotDraftTask';
import {SavedBotTaskWorkspace} from '../components/SavedBotTaskWorkspace';
import {WorkspaceRunbooksSection} from '../components/WorkspaceAdminSections';
import {desktopClient,type VerifiedDesktopIdentity} from '../lib/desktopClient';
import {viewerRestriction} from '../lib/viewerAccess';
/** Host identity/context owns the local editor; service routes independently authorize every saved draft. */
export function AxiomBotView({identity,active=true,onConnectApps}:{identity?:VerifiedDesktopIdentity;active?:boolean;onConnectApps?:()=>void}){
 const config=desktopClient.config;
 const revision=useSyncExternalStore(desktopClient.subscribeContext,desktopClient.getContextRevision,desktopClient.getContextRevision);
 // Revalidation returns a new object even when the verified authority is unchanged.
 // Include the complete verified identity; config/revision still fence credential changes.
 const identityKey=JSON.stringify(identity);
 const fresh=(generation:number)=>({config,revision,identityKey,generation,draft:{ownerKey:`local-bot-workspace:${generation}`,title:'',task:'',context:''} as AxiomBotDraft});
 const [headerActions,setHeaderActions]=useState<HTMLDivElement|null>(null);
 const [scope,setScope]=useState(()=>fresh(0));
 const owned=scope.config===config&&scope.revision===revision&&scope.identityKey===identityKey;
 if(!owned)setScope(fresh(scope.generation+1));
 // Recovery uses only the server-verified paired user, never email or the ephemeral observation actor.
 const recoveryIdentity=identity?.kind==='desktop_session'&&typeof identity.userId==='string'&&identity.userId.length>0&&identity.userId.length<=240&&identity.userId===identity.userId.trim()&&!/[\x00-\x1f\x7f-\x9f]/.test(identity.userId)&&identity.organizationId?{organizationId:identity.organizationId,userId:identity.userId}:undefined;
 const paired=identity?.kind==='desktop_session'&&Boolean(identity.organizationId)&&config.sessionToken?.startsWith('axm.desk.');
 return <section hidden={!active} aria-label="Runbooks workspace" className="bot-workspace flex min-h-0 flex-1 flex-col overflow-hidden">
  <div className="bot-workspace-context studio-task-heading">
   <div><h1>Runbooks</h1><p>Reusable instructions saved in your workspace.</p></div>
   <div ref={setHeaderActions} className="studio-task-heading-actions">
   {onConnectApps&&<button type="button" onClick={onConnectApps} className="rounded-lg border border-white/15 px-3 py-1.5 text-sm text-zinc-300 hover:bg-white/5 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2" aria-describedby="bot-app-access-note">Connect apps</button>}
   </div>
   <span id="bot-app-access-note" className="sr-only">Manage workspace integrations. Runbook actions need their own permissions.</span>
  </div>
  {owned&&paired&&<ProcedureRunbooks/>}
  {owned&&paired?<SavedBotTaskWorkspace headerActionsTarget={headerActions} draftBlockedReason={viewerRestriction(identity!.role,'runbook_draft')} canManageActions={identity!.capabilities.includes('connections:manage')} {...(recoveryIdentity?{recoveryIdentity}:{})} observationIdentity={{workspaceId:identity!.organizationId,actorId:scope.draft.ownerKey}} key={scope.draft.ownerKey} ownerKey={scope.draft.ownerKey} draft={scope.draft} active={active} onDraftChange={next=>setScope(value=>value.config===config&&value.revision===revision&&value.identityKey===identityKey&&next.ownerKey===value.draft.ownerKey?{...value,draft:next}:value)}/>:<p role="status" className="p-6 text-sm text-zinc-400">A verified paired workspace session is required to edit and save a runbook draft. Execution is unavailable.</p>}
 </section>;
}

/** Workspace procedure runbooks, read only once the panel is opened so the saved-instructions editor loads nothing extra. */
function ProcedureRunbooks(){
 const [open,setOpen]=useState(false);
 return <details data-procedure-runbooks onToggle={e=>setOpen((e.currentTarget as HTMLDetailsElement).open)} className="mx-6 mb-3 max-h-[40vh] shrink-0 overflow-auto rounded-lg border border-white/8 p-3"><summary className="cursor-pointer text-sm text-zinc-300">Procedures with approvals: incident, failed-deploy and freeze runbooks</summary>{open&&<div className="mt-3"><WorkspaceRunbooksSection/></div>}</details>;
}
