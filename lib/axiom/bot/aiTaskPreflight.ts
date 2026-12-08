import 'server-only';
import {checkWorkspaceAICredits} from '@/lib/billing/checkWorkspaceAICredits';
import {readInstallationAIMode} from '@/lib/ai/customerHostedConfig';
import {aiTaskSendBlocker,type AiTaskSendBlocker} from './aiTaskSendBlocker';
/** Read before a run is created and again before its single dispatch claim.
 * A refusal here means nothing was sent, so the run ends "failed", never "unknown". */
export async function readAiTaskSendBlocker(organizationId:string):Promise<AiTaskSendBlocker|null>{
 const mode=readInstallationAIMode(process.env.AXIOM_OFFLINE_MODE);
 const credit=mode==='online'?await checkWorkspaceAICredits(organizationId,0,{failClosedOnUsageReadError:true}).catch(()=>null):null;
 return aiTaskSendBlocker({mode,credit:credit?.kind??null});
}
