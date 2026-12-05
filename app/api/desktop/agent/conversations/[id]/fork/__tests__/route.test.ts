import {NextRequest} from 'next/server';
import {beforeEach,expect,it,vi} from 'vitest';
const m=vi.hoisted(()=>({session:vi.fn(),limit:vi.fn(),findConversation:vi.fn(),findTurn:vi.fn(),findTurns:vi.fn(),create:vi.fn(),createMany:vi.fn()}));
vi.mock('@/lib/desktop/resolveRequestDesktopSession',()=>({resolveRequestDesktopSession:m.session}));
vi.mock('@/lib/api/rateLimiter',()=>({consumeToken:m.limit}));
vi.mock('@/lib/db',()=>{
  const tx={agentConversation:{create:m.create},agentConversationTurn:{createMany:m.createMany}};
  return {prisma:{agentConversation:{findFirst:m.findConversation},agentConversationTurn:{findFirst:m.findTurn,findMany:m.findTurns},$transaction:async(run:(t:typeof tx)=>unknown)=>run(tx)}};
});
const t0=new Date('2026-12-05T09:00:00Z'),t1=new Date('2026-12-05T09:00:05Z'),t2=new Date('2026-12-05T09:01:00Z');
beforeEach(()=>{vi.resetAllMocks();
  m.session.mockResolvedValue({userId:'user',organizationId:'org'});m.limit.mockReturnValue({allowed:true});
  m.findConversation.mockResolvedValue({id:'conv_1',title:'Fix login'});
  m.findTurn.mockResolvedValue({id:'turn_3',role:'user',createdAt:t2});
  m.findTurns.mockResolvedValue([{role:'user',content:'Hi',createdAt:t0},{role:'assistant',content:'Hello',createdAt:t1}]);
  m.create.mockResolvedValue({id:'conv_2',title:'Fix login (edited)',createdAt:t2});
  m.createMany.mockResolvedValue({count:2});
});
const params={params:Promise.resolve({id:'conv_1'})};
const request=(body:unknown)=>new NextRequest('https://visionxixlabs.com/api/desktop/agent/conversations/conv_1/fork',{method:'POST',body:JSON.stringify(body)});

it('requires a paired session',async()=>{m.session.mockResolvedValue(undefined);const {POST}=await import('../route');expect((await POST(request({beforeTurnId:'turn_3'}),params)).status).toBe(401);expect(m.create).not.toHaveBeenCalled();});

it('copies only the turns before the chosen user message into a new conversation and leaves the original alone',async()=>{
  const {POST}=await import('../route');
  const response=await POST(request({beforeTurnId:'turn_3'}),params);
  expect(response.status).toBe(201);
  expect(await response.json()).toEqual({ok:true,data:{id:'conv_2',title:'Fix login (edited)',createdAt:t2.toISOString(),forkedFrom:'conv_1',copiedTurns:2}});
  expect(m.findConversation).toHaveBeenCalledWith(expect.objectContaining({where:{id:'conv_1',userId:'user',organizationId:'org'}}));
  expect(m.findTurns).toHaveBeenCalledWith(expect.objectContaining({where:{conversationId:'conv_1',createdAt:{lt:t2}}}));
  expect(m.create).toHaveBeenCalledWith({data:{organizationId:'org',userId:'user',title:'Fix login (edited)'}});
  expect(m.createMany).toHaveBeenCalledWith({data:[{conversationId:'conv_2',role:'user',content:'Hi',createdAt:t0},{conversationId:'conv_2',role:'assistant',content:'Hello',createdAt:t1}]});
});

it('refuses another person\'s conversation and non-user turns',async()=>{
  const {POST}=await import('../route');
  m.findConversation.mockResolvedValueOnce(null);
  expect((await POST(request({beforeTurnId:'turn_3'}),params)).status).toBe(404);
  m.findTurn.mockResolvedValueOnce({id:'turn_3',role:'assistant',createdAt:t2});
  expect((await POST(request({beforeTurnId:'turn_3'}),params)).status).toBe(404);
  expect(m.create).not.toHaveBeenCalled();
});

it.each([{},{beforeTurnId:''},{beforeTurnId:'a b'},{beforeTurnId:'turn_3',extra:1}])('rejects invalid input %j',async body=>{const {POST}=await import('../route');expect((await POST(request(body),params)).status).toBe(400);});

it('hides storage errors',async()=>{m.findConversation.mockRejectedValue(new Error('PRIVATE'));const {POST}=await import('../route');const response=await POST(request({beforeTurnId:'turn_3'}),params);expect(response.status).toBe(503);expect(await response.json()).toEqual({ok:false,error:'conversation_fork_unconfirmed'});});
