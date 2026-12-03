import {beforeEach,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({context:vi.fn(),create:vi.fn(),ticket:vi.fn()}));
vi.mock('@/lib/db',()=>({prisma:{changeTicket:{findFirst:m.ticket}}}));
vi.mock('@/lib/auth/currentContext',()=>({currentContext:m.context}));
vi.mock('@/lib/tauri/releaseResolutionDraft',async actual=>({...await actual<typeof import('@/lib/tauri/releaseResolutionDraft')>(),createReleaseResolutionDraft:m.create}));
const body=()=>({title:'Release checkout fix',applications:['Checkout'],requestDetails:'Ship the payment retry fix.'});
const request=(value:unknown=body(),origin='https://visionxixlabs.com')=>new NextRequest('https://visionxixlabs.com/api/control/tickets/release-draft',{method:'POST',headers:{'Content-Type':'application/json','x-correlation-id':'0f8e8a42-6a3f-4c55-9a7e-0b1b2c3d4e5f',origin},body:JSON.stringify(value)});
const member={isAuthenticated:true,sessionUserId:'user',organizationId:'org',roles:['operator']};
beforeEach(()=>{vi.clearAllMocks();m.context.mockResolvedValue(member);m.create.mockImplementation(async(_db,input)=>({ok:true,replayed:false,request:{id:input.draft.id,title:input.draft.title,status:'draft',version:1,correlationId:input.correlationId}}));});

it('saves a draft for the signed-in member and workspace, ignoring forged tenant fields',async()=>{
 const {POST}=await import('../route');
 const r=await POST(request({...body(),tenantId:'forged',id:'forged'}));
 expect(r.status).toBe(201);
 const b=await r.json();expect(b.ok).toBe(true);expect(b.data.status).toBe('draft');
 expect(m.create).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({organizationId:'org',requesterUserId:'user',draft:expect.objectContaining({tenantId:'org',title:'Release checkout fix'})}));
 expect(m.create.mock.calls[0][1].draft.id).not.toBe('forged');
});
it('refuses cross-site requests and signed-out users',async()=>{
 const {POST}=await import('../route');
 expect((await POST(request(body(),'https://evil.example'))).status).toBe(403);
 m.context.mockResolvedValue({isAuthenticated:false,roles:[]});
 expect((await POST(request())).status).toBe(401);
 expect(m.create).not.toHaveBeenCalled();
});
it.each(['jira','servicenow'])('records the %s source ticket from this workspace only',async provider=>{
 m.ticket.mockResolvedValue({id:'case-1',organizationId:'org',provider,externalKey:'CHG-10'});
 const {POST}=await import('../route');
 expect((await POST(request({...body(),sourceChangeTicketId:'case-1'}))).status).toBe(201);
 expect(m.ticket).toHaveBeenCalledWith(expect.objectContaining({where:{id:'case-1',organizationId:'org'}}));
 expect(m.create).toHaveBeenCalledWith(expect.anything(),expect.objectContaining({draft:expect.objectContaining({sourceTicket:{id:'case-1',provider,reference:'CHG-10'}})}));
});
it('rejects a foreign source ticket and client-supplied provenance',async()=>{
 m.ticket.mockResolvedValue(null);
 const {POST}=await import('../route');
 expect((await POST(request({...body(),sourceChangeTicketId:'case-1'}))).status).toBe(404);
 expect((await POST(request({...body(),sourceTicket:{id:'case-1',provider:'jira',reference:'forged'}}))).status).toBe(400);
 expect(m.create).not.toHaveBeenCalled();
});
it('refuses execution fields and incomplete drafts',async()=>{
 const {POST}=await import('../route');
 for(const data of [{...body(),productionReady:true},{...body(),applications:[]}]) expect((await POST(request(data))).status).toBe(400);
 expect(m.create).not.toHaveBeenCalled();
});
it('stops when the workspace changes mid-request and hides storage errors',async()=>{
 m.context.mockResolvedValueOnce(member).mockResolvedValueOnce({...member,organizationId:'other'});
 const {POST}=await import('../route');
 expect((await POST(request())).status).toBe(403);
 m.context.mockResolvedValue(member);m.create.mockRejectedValue(new Error('private database diagnostic'));
 const r=await POST(request());expect(r.status).toBe(500);expect(await r.text()).not.toContain('private');
});
