/** @vitest-environment jsdom */
import {createElement} from 'react';
import {it,expect,vi,afterEach,beforeEach} from 'vitest';
import {render,screen,cleanup,act} from '@testing-library/react';
const mock=vi.hoisted(()=>({load:vi.fn(),revision:0,listeners:new Set<()=>void>()}));
vi.mock('../../../desktop/src/lib/desktopClient',()=>({desktopClient:{aiCallLog:mock.load,getContextRevision:()=>mock.revision,subscribeContext:(listener:()=>void)=>{mock.listeners.add(listener);return ()=>mock.listeners.delete(listener)}}}));
import {AiCallLogView} from '../../../desktop/src/views/AiCallLogView';
afterEach(cleanup);
beforeEach(()=>{mock.load.mockReset();mock.revision=0});
it('shows reported total-only usage without inferring a breakdown or treating missing data as zero',async()=>{
 mock.load.mockResolvedValue({ok:true,data:{generatedAt:'2026-10-31T00:00:00Z',engines:[],summary:{total:1,ok:1,error:0,timeout:0,shortCircuit:0,totalLatencyMs:10,totalPromptTokens:0,totalCompletionTokens:0},calls:[{id:'fixture',organizationId:'org',engineName:'ad_hoc',model:'fixture/model',outcome:'ok',errorMessage:null,latencyMs:10,promptTokens:null,completionTokens:0,totalTokens:1234,startedAtIso:'2026-10-31T00:00:00Z'}]}});
 render(createElement(AiCallLogView));
 expect(await screen.findByRole('columnheader',{name:'Input tokens'})).toBeTruthy();
 expect(screen.getByRole('columnheader',{name:'Output tokens'})).toBeTruthy();
 expect(screen.getByRole('columnheader',{name:'Total tokens'})).toBeTruthy();
 expect(screen.getByRole('cell',{name:'Not reported'})).toBeTruthy();
 expect(screen.getByRole('cell',{name:'0'})).toBeTruthy();
 expect(screen.getByRole('cell',{name:'1,234'})).toBeTruthy();
 expect(mock.load).toHaveBeenCalledTimes(1);
});

it('clears old workspace data immediately and discards a late previous-workspace response',async()=>{
 let finishOld!:(v:unknown)=>void;
 const data=(model:string)=>({ok:true,data:{generatedAt:'2026-10-31T00:00:00Z',engines:[],summary:{total:1,ok:1,error:0,timeout:0,shortCircuit:0,totalLatencyMs:1,totalPromptTokens:0,totalCompletionTokens:0},calls:[{id:model,organizationId:model,engineName:'ad_hoc',model,outcome:'ok',errorMessage:null,latencyMs:1,promptTokens:null,completionTokens:null,totalTokens:null,startedAtIso:'2026-10-31T00:00:00Z'}]}});
 mock.load.mockResolvedValueOnce(data('old-workspace-model')).mockImplementationOnce(()=>new Promise(resolve=>{finishOld=resolve})).mockResolvedValueOnce(data('new-workspace-model'));
 render(createElement(AiCallLogView));
 expect(await screen.findByText('old-workspace-model')).toBeTruthy();
 await act(async()=>{screen.getByRole('button',{name:'Refresh'}).click()});
 expect(screen.queryByText('old-workspace-model')).toBeNull();
 await act(async()=>{mock.revision++;mock.listeners.forEach(listener=>listener())});
 expect(await screen.findByText('new-workspace-model')).toBeTruthy();
 await act(async()=>{finishOld(data('late-private-old-model'));await Promise.resolve()});
 expect(screen.queryByText('late-private-old-model')).toBeNull();
 expect(screen.getByText('new-workspace-model')).toBeTruthy();
});
it('keeps a newer refresh result when an older request later rejects',async()=>{
 let rejectOld!:(error:Error)=>void;
 const current={ok:true,data:{generatedAt:'2026-10-31T00:00:00Z',engines:[],summary:{total:1,ok:1,error:0,timeout:0,shortCircuit:0,totalLatencyMs:1,totalPromptTokens:0,totalCompletionTokens:0},calls:[{id:'current',organizationId:'org',engineName:'ad_hoc',model:'current-refresh-model',outcome:'ok',errorMessage:null,latencyMs:1,promptTokens:0,completionTokens:0,totalTokens:0,startedAtIso:'2026-10-31T00:00:00Z'}]}};
 mock.load.mockImplementationOnce(()=>new Promise((_resolve,reject)=>{rejectOld=reject})).mockResolvedValueOnce(current);
 render(createElement(AiCallLogView));
 await act(async()=>{screen.getByRole('button',{name:'Refreshing…'}).click()});
 expect(await screen.findByText('current-refresh-model')).toBeTruthy();
 await act(async()=>{rejectOld(new Error('synthetic-private-old-failure'));await Promise.resolve()});
 expect(screen.getByText('current-refresh-model')).toBeTruthy();
 expect(screen.queryByText('AI call log could not be loaded.')).toBeNull();
 expect(screen.queryByText('synthetic-private-old-failure')).toBeNull();
 expect(screen.getByRole('button',{name:'Refresh'})).toBeTruthy();
});

it('never renders an arbitrary failed-response diagnostic',async()=>{
 const privateDiagnostic='synthetic-private-provider-token=fixture-not-real';
 mock.load.mockResolvedValue({ok:false,error:privateDiagnostic});
 render(createElement(AiCallLogView));
 expect(await screen.findByText('AI call log could not be loaded. Refresh to try again.')).toBeTruthy();
 expect(screen.queryByText(privateDiagnostic)).toBeNull();
});
it('keeps a known session recovery message actionable',async()=>{
 mock.load.mockResolvedValue({ok:false,error:'desktop_session_required'});
 render(createElement(AiCallLogView));
 expect(await screen.findByText('Sign in to your workspace again to view AI call history.')).toBeTruthy();
});

it('keeps every feature pickable while one is selected and uses plain health and outcome words',async()=>{
 const engine=(engineName:string,state:string)=>({engineName,state,stats:{windowSize:50,okCount:3,errorCount:1,timeoutCount:0,shortCircuitCount:0,latencyP50Ms:840,latencyP95Ms:1200,promptTokensTotal:12000,completionTokensTotal:3400,successRate:0.75}});
 const all={ok:true,data:{generatedAt:'2026-12-05T00:00:00Z',engines:[engine('council_voter','closed'),engine('triage_rationale','open')],summary:{total:4,ok:3,error:1,timeout:0,shortCircuit:0,totalLatencyMs:1,totalPromptTokens:0,totalCompletionTokens:0},calls:[{id:'f',organizationId:'o',engineName:'triage_rationale',model:'m',outcome:'error',errorMessage:'rate limited',latencyMs:1200,promptTokens:null,completionTokens:null,totalTokens:null,startedAtIso:'2026-12-05T10:00:00Z'}]}};
 const filtered={ok:true,data:{...all.data,engines:[engine('council_voter','closed')],calls:[]}};
 mock.load.mockResolvedValueOnce(all).mockResolvedValueOnce(filtered);
 render(createElement(AiCallLogView));
 expect(await screen.findByText('Paused after errors.')).toBeTruthy();
 expect(screen.getByText('Failed')).toBeTruthy();
 expect(screen.getByText('rate limited')).toBeTruthy();
 expect(screen.getAllByText('840 ms / 1.2 s')).toHaveLength(2);
 await act(async()=>{screen.getByRole('button',{name:'Council voter'}).click()});
 expect(mock.load).toHaveBeenLastCalledWith({take:200,engineName:'council_voter'});
 expect(await screen.findByText('No AI calls yet for Council voter')).toBeTruthy();
 expect(screen.getByRole('button',{name:'Triage rationale'})).toBeTruthy();
 expect(screen.getByRole('button',{name:'Council voter'}).getAttribute('aria-pressed')).toBe('true');
});
