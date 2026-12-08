/** Why a runbook AI task cannot be sent right now, decided before anything is dispatched.
 * Runbook answers are kept only with a verified paid receipt (AI Gateway or the workspace's
 * own Anthropic key). The free starter model and customer-hosted models record no such
 * receipt, so sending there would spend the call and then always end "outcome unconfirmed". */
export type AiTaskSendBlocker='bot_ai_credits_needed'|'bot_ai_credit_check_unavailable'|'bot_ai_lane_unsupported';
export function aiTaskSendBlocker(facts:{mode:'online'|'offline'|'unavailable';credit:'allow'|'block'|null}):AiTaskSendBlocker|null{
 if(facts.mode!=='online')return 'bot_ai_lane_unsupported';
 if(facts.credit===null)return 'bot_ai_credit_check_unavailable';
 return facts.credit==='block'?'bot_ai_credits_needed':null;
}
