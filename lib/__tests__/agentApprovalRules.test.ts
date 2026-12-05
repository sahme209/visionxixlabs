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

it('Approval rules: choosing Always ask for code changes is sent with Build requests and remembered', async () => {
  const summary={id:'rules-chat',title:'Rules',createdAt:'2026-12-05T00:00:00Z',updatedAt:'2026-12-05T00:00:00Z',turnCount:0};
  m.methods.set('listAgentConversations',vi.fn(async()=>({ok:true,data:{conversations:[summary]}})));
  m.methods.set('getAgentConversation',vi.fn(async()=>({ok:true,data:{...summary,turns:[],actions:[]}})));
  m.methods.set('listAgentSkills',vi.fn(async()=>({ok:true,data:{skills:[]}})));
  m.methods.set('aiProviderStatus',vi.fn(async()=>({ok:true,data:{providers:[{provider:'vercel_gateway',models:[{id:'fixture/model',label:'Fixture model',tier:'standard'}]}],policy:{enabled:true,allowedProviders:['vercel_gateway'],modelSelections:{vercel_gateway:'fixture/model'},fallbackOrder:['vercel_gateway']}}})));
  const send=vi.fn(async()=>({ok:true,data:{reply:'Done.',proposal:null,usage:{decisionSteps:1,inputTokens:1,outputTokens:1,totalTokens:2}}}));
  m.methods.set('sendAgentMessage',send);
  const view=render(createElement(AgentChatView,{identity:identity()}));
  await waitFor(()=>expect((screen.getByLabelText('Agent request') as HTMLTextAreaElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:/^Details/}));
  const rules=screen.getByRole('region',{name:'Approval rules'});
  expect(rules.textContent).toContain('Merging into the default branch');
  const commits=screen.getByLabelText('Write code on its v19/ branches') as HTMLSelectElement;
  expect(commits.value).toBe('allow');
  fireEvent.change(commits,{target:{value:'ask'}});
  fireEvent.change(screen.getByLabelText('Agent request'),{target:{value:'Add search'}});
  await waitFor(()=>expect((screen.getByRole('button',{name:'Send'}) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole('button',{name:'Send'}));
  await waitFor(()=>expect(send).toHaveBeenCalledTimes(1));
  expect((send.mock.calls[0] as unknown[])[3]).toMatchObject({operationMode:'build',askFirst:['commits']});
  view.unmount();
  render(createElement(AgentChatView,{identity:identity()}));
  await waitFor(()=>expect((screen.getByLabelText('Agent request') as HTMLTextAreaElement).disabled).toBe(false));
  // The Details panel stays open: that choice is remembered too.
  expect(screen.getByRole('complementary',{name:'Agent details'})).toBeTruthy();
  expect((screen.getByLabelText('Write code on its v19/ branches') as HTMLSelectElement).value).toBe('ask');
  expect((screen.getByLabelText('Create its own v19/ working branches') as HTMLSelectElement).value).toBe('allow');
});
