// @vitest-environment jsdom
import {afterEach,expect,it,vi} from 'vitest';
import {createElement} from 'react';
import {render,screen,within,cleanup,fireEvent} from '@testing-library/react';
vi.mock('@tauri-apps/api/core',()=>({invoke:vi.fn()}));
import {Sidebar} from '../../desktop/src/components/Sidebar';
import {applyDesktopPreferences,type DesktopPreferences} from '../../desktop/src/lib/preferences';
afterEach(()=>{cleanup();vi.unstubAllGlobals();delete document.documentElement.dataset.theme;});
it('keeps admin, cockpit and help in the menu without repeating the tab row',()=>{
 const go=vi.fn(),close=vi.fn(),settings=vi.fn(),docs=vi.fn(),commands=vi.fn();
 render(createElement(Sidebar,{activeView:'agent',onNavigate:go,open:true,onClose:close,onOpenSettings:settings,onOpenDocs:docs,onOpenCommands:commands}));
 const menu=screen.getByRole('dialog',{name:'Navigation menu'});
 for(const tab of ['Deployments','Tickets','Agent','Runbooks','Repositories','Batches','Apps & Skills'])expect(within(menu).queryByRole('button',{name:tab})).toBeNull();
 const admin=within(menu).getByRole('navigation',{name:'Workspace admin'});
 expect(within(admin).getAllByRole('button').map(x=>x.textContent)).toEqual(['Team & permissions','Environments','Approval checks','Privileged access','Audit','API keys','Integrations','Usage & billing']);
 fireEvent.click(within(admin).getByRole('button',{name:'Environments'}));expect(settings).toHaveBeenCalledWith('environments');expect(close).toHaveBeenCalledTimes(1);
 const cockpit=within(menu).getByRole('navigation',{name:'Web cockpit'});
 expect(within(cockpit).getByRole('button',{name:'Governance (opens in your browser)'})).toBeTruthy();
 const help=within(menu).getByRole('navigation',{name:'Help'});
 fireEvent.click(within(help).getByRole('button',{name:/Documentation/}));expect(docs).toHaveBeenCalledTimes(1);
 fireEvent.keyDown(menu,{key:'Escape'});expect(close).toHaveBeenCalledTimes(3);
 expect(go).not.toHaveBeenCalled();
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
