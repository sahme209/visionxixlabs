// @vitest-environment jsdom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {createElement} from 'react';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import type {VerifiedDesktopIdentity} from '../../desktop/src/lib/desktopClient';
const m=vi.hoisted(()=>({config:{apiBase:'https://axiom.test',sessionToken:'axm.desk.synthetic'},methods:new Map<string,ReturnType<typeof vi.fn>>()}));
vi.mock('../../desktop/src/lib/desktopClient',()=>({desktopClient:new Proxy({}, {get(_target,key){if(key==='config')return m.config;if(key==='getContextRevision')return()=>1;if(key==='subscribeContext')return()=>()=>undefined;const name=String(key);if(!m.methods.has(name))m.methods.set(name,vi.fn(async()=>({ok:false,error:'synthetic_unavailable'})));return m.methods.get(name);}})}));
vi.mock('../../desktop/src/lib/preferences',()=>({readDesktopPreferences:async()=>({})}));
import {AgentChatView} from '../../desktop/src/views/AgentChatView';
const identity=():VerifiedDesktopIdentity=>({kind:'desktop_session',organizationId:'tenant',email:'verified@example.invalid',capabilities:[],access:{allowed:true,code:'active',title:'Active',message:'Synthetic verified access',planTier:'pro',billingStatus:'active',accessRequestPath:'/access',pricingPath:'/pricing'}});
beforeEach(()=>{m.methods.clear();window.localStorage.clear();Element.prototype.scrollIntoView=vi.fn();Element.prototype.scrollTo=vi.fn();});afterEach(cleanup);

it('Plan mode ends with a sign-off, and Build this plan sends the go-ahead in Build mode', async () => {
  const summary={id:'plan-chat',title:'Plan',createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z',turnCount:0};
  const turns: Array<{id:string;role:string;content:string}> = [];
  m.methods.set('listAgentConversations',vi.fn(async()=>({ok:true,data:{conversations:[summary]}})));
  m.methods.set('getAgentConversation',vi.fn(async()=>({ok:true,data:{...summary,turns:[...turns],actions:[]}})));
  m.methods.set('listAgentSkills',vi.fn(async()=>({ok:true,data:{skills:[]}})));
  m.methods.set('aiProviderStatus',vi.fn(async()=>({ok:true,data:{providers:[{provider:'vercel_gateway',models:[{id:'fixture/model',label:'Fixture model',tier:'standard'}]}],policy:{enabled:true,allowedProviders:['vercel_gateway'],modelSelections:{vercel_gateway:'fixture/model'},fallbackOrder:['vercel_gateway']}}})));
  const send=vi.fn(async(_id:unknown,instruction:unknown)=>{
    const reply = send.mock.calls.length===1 ? 'Plan: add a search box, test it, open a pull request.' : 'Building on v19/search.';
    turns.push({id:`u${turns.length}`,role:'user',content:String(instruction)},{id:`a${turns.length}`,role:'assistant',content:reply});
    return {ok:true,data:{reply,proposal:null,usage:{decisionSteps:1,inputTokens:1,outputTokens:1,totalTokens:2}}};
  });
  m.methods.set('sendAgentMessage',send);
  render(createElement(AgentChatView,{identity:identity()}));
  await waitFor(()=>expect((screen.getByLabelText('Agent request') as HTMLTextAreaElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'Mode: Build'}));
  fireEvent.click(screen.getByRole('menuitemradio',{name:/^Plan/}));
  fireEvent.change(screen.getByLabelText('Agent request'),{target:{value:'Add search'}});
  await waitFor(()=>expect((screen.getByRole('button',{name:'Send'}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  await waitFor(()=>expect(send).toHaveBeenCalledTimes(1));
  expect((send.mock.calls[0] as unknown[])[3]).toMatchObject({operationMode:'plan'});
  const build = await screen.findByRole('button',{name:'Build this plan'});
  expect(screen.getByRole('region',{name:'Plan sign-off'}).textContent).toContain('Nothing has changed yet');
  fireEvent.click(build);
  await waitFor(()=>expect(send).toHaveBeenCalledTimes(2));
  expect((send.mock.calls[1] as unknown[])[1]).toContain('Go ahead and build it');
  expect((send.mock.calls[1] as unknown[])[3]).toMatchObject({operationMode:'build'});
  await waitFor(()=>expect(screen.queryByRole('button',{name:'Build this plan'})).toBeNull());
});
