import {beforeEach,expect,it,vi} from 'vitest';
import {NextRequest} from 'next/server';
const m=vi.hoisted(()=>({context:vi.fn(),membership:vi.fn(),incident:vi.fn(),assignment:vi.fn(),updates:vi.fn(),owners:vi.fn(),candidates:vi.fn(),evidence:vi.fn(),transition:vi.fn(),assign:vi.fn(),update:vi.fn()}));
vi.mock('@/lib/db',()=>({prisma:{orgMembership:{findFirst:m.membership},deploymentIncident:{findFirst:m.incident},deploymentIncidentAssignment:{findUnique:m.assignment},deploymentIncidentUpdate:{findMany:m.updates}}}));
vi.mock('@/lib/auth/currentContext',()=>({currentContext:m.context}));
vi.mock('@/lib/releaseops/incidentAssignments',()=>({incidentOwners:m.owners,assignmentCandidates:m.candidates}));
vi.mock('@/lib/releaseops/incidentActionStore',async actual=>({...await actual<typeof import('@/lib/releaseops/incidentActionStore')>(),readAttachableEvidence:m.evidence,transitionIncident:m.transition,assignIncident:m.assign,addIncidentUpdate:m.update}));
const member={isAuthenticated:true,sessionUserId:'user',organizationId:'org',roles:['operator']};
const updated=new Date('2026-12-01T10:00:00.000Z');
const get=(query='?incidentId=inc-1')=>new NextRequest(`https://visionxixlabs.com/api/control/tickets/incident${query}`);
const post=(value:unknown,origin='https://visionxixlabs.com')=>new NextRequest('https://visionxixlabs.com/api/control/tickets/incident',{method:'POST',headers:{'Content-Type':'application/json',origin},body:JSON.stringify(value)});
const scope={workspaceId:'org',actorId:'user',incidentId:'inc-1',releaseId:'rel-1',attemptId:'0f8e8a42-6a3f-4c55-9a7e-0b1b2c3d4e5f'};
beforeEach(()=>{
 vi.clearAllMocks();
 m.context.mockResolvedValue(member);m.membership.mockResolvedValue({role:'operator'});
 m.incident.mockResolvedValue({id:'inc-1',releaseId:'rel-1',title:'Checkout errors',status:'open',updatedAt:updated});
 m.assignment.mockResolvedValue(null);m.owners.mockResolvedValue(new Map([['inc-1',{state:'unassigned'}]]));
 m.candidates.mockResolvedValue([{userId:'user',displayName:'Sam'}]);m.evidence.mockResolvedValue(null);
 m.updates.mockResolvedValue([{id:'note-1',body:'Rolled back',createdAt:updated,authorUserId:'user',evidenceJson:null}]);
});

it('reads one incident in the signed-in workspace with what this role may do',async()=>{
 const {GET}=await import('../route');
 const r=await GET(get());expect(r.status).toBe(200);
 const {data}=await r.json();
 expect(data).toMatchObject({workspaceId:'org',actorId:'user',status:'open',incidentRevision:updated.toISOString(),canChangeStatus:true,canAddUpdate:true,owner:{state:'unassigned'}});
 expect(data.notes).toEqual([{id:'note-1',body:'Rolled back',recordedAt:updated.toISOString(),authoredByYou:true}]);
 expect(m.incident).toHaveBeenCalledWith(expect.objectContaining({where:{id:'inc-1',organizationId:'org'}}));
});
it('lets a security reviewer add notes but not change status or owners',async()=>{
 m.membership.mockResolvedValue({role:'security_reviewer'});
 const {GET}=await import('../route');
 const {data}=await (await GET(get())).json();
 expect(data).toMatchObject({canChangeStatus:false,canAddUpdate:true,candidates:[]});
 expect(m.candidates).not.toHaveBeenCalled();
});
it('refuses bad queries, signed-out users, non-members and other workspaces',async()=>{
 const {GET}=await import('../route');
 expect((await GET(get('?incidentId=inc-1&x=1'))).status).toBe(400);
 m.incident.mockResolvedValueOnce(null);expect((await GET(get())).status).toBe(404);
 m.membership.mockResolvedValueOnce(null);expect((await GET(get())).status).toBe(403);
 m.context.mockResolvedValue({isAuthenticated:false,roles:[]});expect((await GET(get())).status).toBe(401);
});
it('changes status through the shared incident store as the signed-in member',async()=>{
 m.transition.mockResolvedValue({...scope,action:'mitigate',status:'mitigated'});
 const {POST}=await import('../route');
 const command={...scope,action:'mitigate',previousStatus:'open',expectedRevision:updated.toISOString()};
 const r=await POST(post({type:'status',command}));expect(r.status).toBe(200);
 expect(m.transition).toHaveBeenCalledWith({organizationId:'org',userId:'user'},command,expect.any(Function));
 const capture=m.transition.mock.calls[0][2];
 await expect(capture({})).resolves.toBeTypeOf('function');
 m.context.mockResolvedValueOnce({...member,organizationId:'other'});
 await expect(capture({})).rejects.toThrow();
});
it('assigns owners and adds updates with cockpit audit wording',async()=>{
 m.assign.mockResolvedValue({ok:1});m.update.mockResolvedValue({row:{id:'note-2'},inserted:true});
 const {POST}=await import('../route');
 expect((await POST(post({type:'assign',command:{...scope,incidentRevision:updated.toISOString(),expectedAssignmentRevision:null,ownerUserId:'user'}}))).status).toBe(200);
 expect(m.assign.mock.calls[0][3]).toBe('in the web cockpit');
 const r=await POST(post({type:'update',command:{...scope,body:'Paged on-call'}}));
 expect((await r.json()).data).toEqual({updateId:'note-2'});
 expect(m.update.mock.calls[0][3]).toMatch(/web cockpit/);
});
it('refuses cross-site, malformed and refused actions without leaking storage errors',async()=>{
 const {POST}=await import('../route');
 const {IncidentActionRefusal}=await import('@/lib/releaseops/incidentActionStore');
 expect((await POST(post({type:'update',command:{...scope,body:'x'}},'https://evil.example'))).status).toBe(403);
 expect((await POST(post({type:'delete',command:scope}))).status).toBe(400);
 m.update.mockRejectedValueOnce(new IncidentActionRefusal(409,'incident_update_attempt_conflict'));
 const refused=await POST(post({type:'update',command:{...scope,body:'x'}}));
 expect(refused.status).toBe(409);expect((await refused.json()).error).toBe('incident_update_attempt_conflict');
 m.update.mockRejectedValueOnce(new Error('private database diagnostic'));
 const broken=await POST(post({type:'update',command:{...scope,body:'x'}}));
 expect(broken.status).toBe(503);expect(await broken.text()).not.toContain('private');
});
it('stops when the workspace changes before replying',async()=>{
 m.update.mockResolvedValue({row:{id:'note-2'},inserted:true});
 m.context.mockResolvedValueOnce(member).mockResolvedValueOnce({...member,organizationId:'other'});
 const {POST}=await import('../route');
 expect((await POST(post({type:'update',command:{...scope,body:'x'}}))).status).toBe(403);
});
