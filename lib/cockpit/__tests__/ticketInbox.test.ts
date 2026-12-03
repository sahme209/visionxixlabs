import {expect,it} from 'vitest';
import {canStartReleaseFrom,inTicketFilter,parseTicketFilter,type TicketInboxRow} from '../ticketInbox';
const change=(status:string,provider='jira'):TicketInboxRow=>({kind:'change',id:'c',reference:'CHG-1',title:'t',provider:provider as 'jira',status,priority:'normal',webUrl:null,at:'2026-12-01T00:00:00Z',linkedReleaseCount:0});
const incident=(status:string):TicketInboxRow=>({kind:'incident',id:'i',reference:'i',title:'t',status,severity:'high',webUrl:null,at:'2026-12-01T00:00:00Z',releaseId:'r'});
it('uses the desktop open and resolved rules',()=>{
 expect(inTicketFilter(change('approved'),'open')).toBe(true);
 expect(inTicketFilter(change('implemented'),'open')).toBe(false);
 expect(inTicketFilter(change('implemented'),'resolved')).toBe(true);
 expect(inTicketFilter(incident('mitigated'),'open')).toBe(true);
 expect(inTicketFilter(incident('resolved'),'resolved')).toBe(true);
 expect(inTicketFilter(incident('open'),'changes')).toBe(false);
 expect(inTicketFilter(incident('open'),'incidents')).toBe(true);
});
it('starts release drafts only from Jira or ServiceNow change tickets',()=>{
 expect(canStartReleaseFrom(change('pending','servicenow'))).toBe(true);
 expect(canStartReleaseFrom(change('pending','unknown'))).toBe(false);
 expect(canStartReleaseFrom(incident('open'))).toBe(false);
});
it('defaults unknown filters to open',()=>{expect(parseTicketFilter('nope')).toBe('open');expect(parseTicketFilter('all')).toBe('all');});
