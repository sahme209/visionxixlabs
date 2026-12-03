/** @vitest-environment jsdom */
import {createElement} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:vi.fn()})}));
import {allowedStatusActions,IncidentActions,type IncidentDetail} from '../IncidentActions';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const detail=(over:Partial<IncidentDetail>={}):IncidentDetail=>({workspaceId:'org',actorId:'user',incidentId:'inc-1',releaseId:'rel-1',title:'Checkout errors',status:'open',
 incidentRevision:'2026-12-01T10:00:00.000Z',assignmentRevision:null,owner:{state:'unassigned'},canChangeStatus:true,canAddUpdate:true,
 candidates:[{userId:'u2',displayName:'Dana'}],candidatesLimited:false,attachableEvidence:null,notes:[],notesLimited:false,...over});
const ok=(data:unknown)=>new Response(JSON.stringify({ok:true,data}),{status:200});

it('offers only the status changes the lifecycle allows, with desktop wording',()=>{
 expect(allowedStatusActions('open')).toEqual(['mitigate','resolve','wont_fix']);
 expect(allowedStatusActions('mitigated')).toEqual(['resolve','reopen','wont_fix']);
 expect(allowedStatusActions('resolved')).toEqual([]);
});
it('confirms a status change and sends the current revision',async()=>{
 const f=vi.fn().mockResolvedValueOnce(ok(detail())).mockResolvedValueOnce(ok({})).mockResolvedValue(ok(detail({status:'mitigated'})));
 vi.stubGlobal('fetch',f);
 render(createElement(IncidentActions,{incidentId:'inc-1',reference:'Checkout errors'}));
 fireEvent.click(screen.getByRole('button',{name:'Investigate incident Checkout errors'}));
 fireEvent.click(await screen.findByRole('button',{name:'Mark mitigated'}));
 fireEvent.click(screen.getByRole('button',{name:'Confirm status change'}));
 await waitFor(()=>expect(screen.getByRole('button',{name:'Reopen incident'})).toBeTruthy());
 const sent=JSON.parse(f.mock.calls[1][1].body);
 expect(sent).toMatchObject({type:'status',command:{workspaceId:'org',actorId:'user',incidentId:'inc-1',releaseId:'rel-1',action:'mitigate',previousStatus:'open',expectedRevision:'2026-12-01T10:00:00.000Z'}});
});
it('retries a lost note under the same attempt and keeps the text',async()=>{
 const f=vi.fn().mockResolvedValueOnce(ok(detail())).mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(ok({updateId:'n'})).mockResolvedValue(ok(detail()));
 vi.stubGlobal('fetch',f);
 render(createElement(IncidentActions,{incidentId:'inc-1',reference:'Checkout errors'}));
 fireEvent.click(screen.getByRole('button',{name:'Investigate incident Checkout errors'}));
 fireEvent.change(await screen.findByLabelText('Investigation note'),{target:{value:'Rolled back to 1.4'}});
 fireEvent.click(screen.getByRole('button',{name:'Add update'}));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toMatch(/not confirmed/));
 expect((screen.getByLabelText('Investigation note') as HTMLTextAreaElement).value).toBe('Rolled back to 1.4');
 fireEvent.click(screen.getByRole('button',{name:'Add update'}));
 await waitFor(()=>expect((screen.getByLabelText('Investigation note') as HTMLTextAreaElement).value).toBe(''));
 expect(JSON.parse(f.mock.calls[1][1].body).command.attemptId).toBe(JSON.parse(f.mock.calls[2][1].body).command.attemptId);
});
it('hides status and owner controls from roles that can only add notes',async()=>{
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue(ok(detail({canChangeStatus:false,candidates:[]}))));
 render(createElement(IncidentActions,{incidentId:'inc-1',reference:'Checkout errors'}));
 fireEvent.click(screen.getByRole('button',{name:'Investigate incident Checkout errors'}));
 await screen.findByLabelText('Investigation note');
 expect(screen.queryByRole('button',{name:'Mark mitigated'})).toBeNull();
 expect(screen.queryByRole('button',{name:'Save owner'})).toBeNull();
 expect(screen.getByText(/Owners, admins and operators/)).toBeTruthy();
});
