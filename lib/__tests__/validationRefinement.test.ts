// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {createElement} from 'react';
import {render,screen,within,cleanup,fireEvent} from '@testing-library/react';
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
import {Sidebar} from '../../desktop/src/components/Sidebar';
import {applyDesktopPreferences,type DesktopPreferences} from '../../desktop/src/lib/preferences';
afterEach(()=>{cleanup();vi.unstubAllGlobals();delete document.documentElement.dataset.theme;});
it('keeps workspace, resources and bottom destinations separate in the menu without losing routes',()=>{
 const go=vi.fn(),close=vi.fn();render(createElement(Sidebar,{activeView:'agent',onNavigate:go,open:true,onClose:close}));
 const menu=screen.getByRole('dialog',{name:'Navigation menu'});
 const workspace=within(menu).getByRole('navigation',{name:'V19 workspace'});
 expect(within(workspace).getAllByRole('button').map(x=>x.textContent)).toEqual(['Deployments','Tickets','Agent','Runbooks','Repositories','Batches','Apps & Skills']);
 const utility=screen.getByRole('navigation',{name:'Workspace utilities'});
 expect(within(utility).getAllByRole('button').map(x=>x.textContent)).toEqual(['Documentation','Settings']);
 fireEvent.click(screen.getByRole('button',{name:'Deployments'}));expect(go).toHaveBeenCalledWith('deployment-requests');expect(close).toHaveBeenCalledTimes(1);
 fireEvent.click(screen.getByRole('button',{name:'Tickets'}));expect(go).toHaveBeenCalledWith('tickets');
 fireEvent.click(screen.getByRole('button',{name:'Runbooks'}));expect(go).toHaveBeenCalledWith('axiom-bot');
 fireEvent.click(screen.getByRole('button',{name:'Batches'}));expect(go).toHaveBeenCalledWith('airflow-automation');
 fireEvent.keyDown(menu,{key:'Escape'});expect(close).toHaveBeenCalledTimes(5);
});
it('keeps the closed menu out of the way and out of the accessibility tree',()=>{
 render(createElement(Sidebar,{activeView:'agent',onNavigate:vi.fn()}));
 expect(screen.queryByRole('dialog',{name:'Navigation menu'})).toBeNull();
 expect(screen.queryByRole('button',{name:'Deployments'})).toBeNull();
});
it('applies explicit light and dark themes without changing their saved meaning',()=>{
 const base={interface_density:'comfortable',reduce_motion:false,high_contrast:false};
 applyDesktopPreferences({...base,theme:'light'} as DesktopPreferences);expect(document.documentElement.dataset.theme).toBe('light');
 applyDesktopPreferences({...base,theme:'dark'} as DesktopPreferences);expect(document.documentElement.dataset.theme).toBe('dark');
});
it('follows system theme changes only while system is selected and removes obsolete listeners',()=>{
 let listener:((e:{matches:boolean})=>void)|undefined;const remove=vi.fn();
 vi.stubGlobal('matchMedia',()=>({matches:false,addEventListener:(_n:string,fn:typeof listener)=>{listener=fn;},removeEventListener:remove}));
 const base={interface_density:'comfortable',reduce_motion:false,high_contrast:false};
 applyDesktopPreferences({...base,theme:'system'} as unknown as DesktopPreferences);expect(document.documentElement.dataset.theme).toBe('light');
 listener?.({matches:true});expect(document.documentElement.dataset.theme).toBe('dark');
 applyDesktopPreferences({...base,theme:'light'} as DesktopPreferences);expect(remove).toHaveBeenCalled();
 listener?.({matches:true});expect(document.documentElement.dataset.theme).toBe('light');
});
