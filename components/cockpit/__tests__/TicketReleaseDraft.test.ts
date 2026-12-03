/** @vitest-environment jsdom */
import {createElement} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {TicketReleaseDraft} from '../TicketReleaseDraft';
afterEach(()=>{cleanup();vi.unstubAllGlobals();});
const fill=()=>{
 fireEvent.change(screen.getByLabelText('Applications'),{target:{value:'Checkout, Billing'}});
 fireEvent.change(screen.getByLabelText('What needs to be released?'),{target:{value:'Ship the retry fix'}});
};
it('saves from a source ticket and retries a lost reply under the same request id',async()=>{
 const f=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(new Response(JSON.stringify({ok:true,data:{id:'d1',version:1,status:'draft'}}),{status:201}));
 vi.stubGlobal('fetch',f);
 render(createElement(TicketReleaseDraft,{source:{id:'case-1',reference:'CHG-10',provider:'servicenow',title:'Patch checkout'}}));
 fireEvent.click(screen.getByRole('button',{name:'Start release draft from CHG-10'}));
 expect((screen.getByLabelText('Request title') as HTMLInputElement).value).toBe('Patch checkout');
 fill();
 fireEvent.click(screen.getByRole('button',{name:'Save draft'}));
 await waitFor(()=>expect(screen.getByRole('alert').textContent).toMatch(/not confirmed saved/));
 fireEvent.click(screen.getByRole('button',{name:'Save draft'}));
 await waitFor(()=>expect(screen.getByRole('status').textContent).toMatch(/Draft saved/));
 expect(f.mock.calls[0][1].headers['x-correlation-id']).toBe(f.mock.calls[1][1].headers['x-correlation-id']);
 expect(JSON.parse(f.mock.calls[1][1].body)).toEqual({title:'Patch checkout',applications:['Checkout','Billing'],requestDetails:'Ship the retry fix',sourceChangeTicketId:'case-1'});
});
it('keeps unsent fields on Close and clears them on Discard',()=>{
 render(createElement(TicketReleaseDraft));
 fireEvent.click(screen.getByRole('button',{name:'Release from ticket'}));
 fill();
 fireEvent.click(screen.getByRole('button',{name:'Close'}));
 fireEvent.click(screen.getByRole('button',{name:'Release from ticket'}));
 expect((screen.getByLabelText('Applications') as HTMLInputElement).value).toBe('Checkout, Billing');
 fireEvent.click(screen.getByRole('button',{name:'Discard draft'}));
 fireEvent.click(screen.getByRole('button',{name:'Release from ticket'}));
 expect((screen.getByLabelText('Applications') as HTMLInputElement).value).toBe('');
});
it('asks for the required fields before calling the server',()=>{
 const f=vi.fn();vi.stubGlobal('fetch',f);
 render(createElement(TicketReleaseDraft));
 fireEvent.click(screen.getByRole('button',{name:'Release from ticket'}));
 fireEvent.click(screen.getByRole('button',{name:'Save draft'}));
 expect(screen.getByRole('alert').textContent).toMatch(/Add a title/);
 expect(f).not.toHaveBeenCalled();
});
