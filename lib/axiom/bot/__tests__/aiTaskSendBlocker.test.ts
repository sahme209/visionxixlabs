import {it,expect} from 'vitest';
import {aiTaskSendBlocker} from '../aiTaskSendBlocker';
it('allows a send only online with paid credit',()=>{expect(aiTaskSendBlocker({mode:'online',credit:'allow'})).toBeNull()});
it('names the reason nothing will be sent',()=>{
 expect(aiTaskSendBlocker({mode:'online',credit:'block'})).toBe('bot_ai_credits_needed');
 expect(aiTaskSendBlocker({mode:'online',credit:null})).toBe('bot_ai_credit_check_unavailable');
 expect(aiTaskSendBlocker({mode:'offline',credit:'allow'})).toBe('bot_ai_lane_unsupported');
 expect(aiTaskSendBlocker({mode:'unavailable',credit:null})).toBe('bot_ai_lane_unsupported');
});
