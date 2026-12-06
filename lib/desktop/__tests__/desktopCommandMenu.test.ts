/** @vitest-environment jsdom */
import {createElement} from 'react';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {WorkspaceCommands} from '../../../desktop/src/components/WorkspaceCommands';
vi.mock('@tauri-apps/plugin-shell',()=>({open:vi.fn(async()=>undefined)}));
afterEach(()=>{cleanup();localStorage.clear();});

it.each([{metaKey: true}, {ctrlKey: true}])('opens command search with K without navigating (%j)', modifier => {
  const navigate = vi.fn(), change = vi.fn();
  render(createElement(WorkspaceCommands, {open: false, onOpenChange: change, onNavigate: navigate}));

  const event = new KeyboardEvent('keydown', {key: 'k', bubbles: true, cancelable: true, ...modifier});
  fireEvent(window, event);

  expect(event.defaultPrevented).toBe(true);
  expect(change).toHaveBeenCalledExactlyOnceWith(true);
  expect(navigate).not.toHaveBeenCalled();
});

it.each([{isComposing: true}, {keyCode: 229}, {altKey: true}, {shiftKey: true}])('leaves unrelated K chords and composition alone (%j)', signal => {
  const navigate = vi.fn(), change = vi.fn();
  render(createElement(WorkspaceCommands, {open: false, onOpenChange: change, onNavigate: navigate}));

  const event = new KeyboardEvent('keydown', {key: 'k', ctrlKey: true, bubbles: true, cancelable: true, ...signal});
  fireEvent(window, event);

  expect(event.defaultPrevented).toBe(false);
  expect(change).not.toHaveBeenCalled();
  expect(navigate).not.toHaveBeenCalled();
});

it('opens from the keyboard and navigates only to a searchable known destination',()=>{const navigate=vi.fn(),change=vi.fn();render(createElement(WorkspaceCommands,{open:false,onOpenChange:change,onNavigate:navigate}));fireEvent.keyDown(window,{key:'p',metaKey:true,shiftKey:true});expect(change).toHaveBeenCalledWith(true);expect(navigate).not.toHaveBeenCalled();});
it('filters destinations and executes the selected result with Enter',()=>{const navigate=vi.fn(),close=vi.fn();render(createElement(WorkspaceCommands,{open:true,onOpenChange:close,onNavigate:navigate}));fireEvent.change(screen.getByRole('combobox',{name:'Search desktop commands'}),{target:{value:'repository'}});expect(screen.getAllByRole('option')).toHaveLength(1);fireEvent.keyDown(screen.getByRole('combobox'),{key:'Enter'});expect(navigate).toHaveBeenCalledWith('repository-workspace');expect(close).toHaveBeenCalledWith(false);});
it('does not execute a hidden command when nothing matches and closes with Escape',()=>{const navigate=vi.fn(),close=vi.fn();render(createElement(WorkspaceCommands,{open:true,onOpenChange:close,onNavigate:navigate}));fireEvent.change(screen.getByRole('combobox'),{target:{value:'delete production'}});fireEvent.keyDown(screen.getByRole('combobox'),{key:'Enter'});expect(navigate).not.toHaveBeenCalled();expect(screen.getByText('No matching commands.')).toBeTruthy();fireEvent.keyDown(screen.getByRole('combobox'),{key:'Escape'});expect(close).toHaveBeenCalledWith(false);});
it('moves the selection with arrow keys and preserves normal typing outside the shortcut',()=>{const close=vi.fn(),navigate=vi.fn();render(createElement(WorkspaceCommands,{open:true,onOpenChange:close,onNavigate:navigate}));const field=screen.getByRole('combobox');fireEvent.keyDown(field,{key:'ArrowDown'});fireEvent.keyDown(field,{key:'Enter'});expect(navigate).toHaveBeenCalledWith('repository-workspace');});
it('lets the close button activate with Enter without running a destination',()=>{const navigate=vi.fn(),close=vi.fn();render(createElement(WorkspaceCommands,{open:true,onOpenChange:close,onNavigate:navigate}));fireEvent.keyDown(screen.getByRole('button',{name:'Close commands'}),{key:'Enter'});expect(navigate).not.toHaveBeenCalled();});

it.each(["V19", "Axiom Bot"])('finds Runbooks through the former %s name without running a task', query => {
 const navigate = vi.fn(), close = vi.fn();
 render(createElement(WorkspaceCommands, {open: true, onOpenChange: close, onNavigate: navigate}));
 const search = screen.getByRole('combobox');
 fireEvent.change(search, {target: {value: query}});
 expect(screen.getByRole('option', {name: 'Open Runbooks'})).toBeTruthy();
 fireEvent.keyDown(search, {key: 'Enter'});
 expect(navigate).toHaveBeenCalledExactlyOnceWith('axiom-bot');
 expect(close).toHaveBeenCalledWith(false);
});

it('finds the existing Apps and skills workspace using connection names without connecting or executing',()=>{
 const navigate=vi.fn(),close=vi.fn();render(createElement(WorkspaceCommands,{open:true,onOpenChange:close,onNavigate:navigate}));
 fireEvent.change(screen.getByRole('combobox'),{target:{value:'Outlook'}});
 expect(screen.getByRole('option',{name:'Open Apps & Skills'})).toBeTruthy();expect(screen.getByText('Connections and reusable skills')).toBeTruthy();expect(navigate).not.toHaveBeenCalled();
 fireEvent.keyDown(screen.getByRole('combobox'),{key:'Enter'});expect(navigate).toHaveBeenCalledExactlyOnceWith('plugins-skills');
});
it.each(['Enter','Escape','ArrowDown','ArrowUp','Home','End'].flatMap(key=>[{key,isComposing:true},{key,keyCode:229}]))('preserves command search, selection and focus during composition (%j)',({key,...signal})=>{
 const navigate=vi.fn(),close=vi.fn();render(createElement(WorkspaceCommands,{open:true,onOpenChange:close,onNavigate:navigate}));
 const field=screen.getByRole('combobox',{name:'Search desktop commands'});fireEvent.change(field,{target:{value:'Open'}});field.focus();
 const selected=field.getAttribute('aria-activedescendant'),event=new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,...signal});fireEvent(field,event);
 expect(event.defaultPrevented).toBe(false);expect(navigate).not.toHaveBeenCalled();expect(close).not.toHaveBeenCalled();expect(field).toHaveProperty('value','Open');expect(field.getAttribute('aria-activedescendant')).toBe(selected);expect(document.activeElement).toBe(field);
});
it.each([{isComposing:true},{keyCode:229}])('does not open or cancel the global command shortcut during composition (%j)',signal=>{
 const navigate=vi.fn(),change=vi.fn();render(createElement(WorkspaceCommands,{open:false,onOpenChange:change,onNavigate:navigate}));
 const event=new KeyboardEvent('keydown',{key:'p',ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true,...signal});fireEvent(window,event);
 expect(event.defaultPrevented).toBe(false);expect(change).not.toHaveBeenCalled();expect(navigate).not.toHaveBeenCalled();
});

it('finds a loaded release by name and opens that exact version', async () => {
  const {desktopClient} = await import('../../../desktop/src/lib/desktopClient');
  vi.spyOn(desktopClient, 'deploymentRequests').mockResolvedValue({ok: true, data: [
    {id: 'rel-pay', version: 3, title: 'Payments API', status: 'submitted', releaseContext: {scope: {targetEnvironment: 'production'}}},
    {id: 'rel-inv', version: 1, title: 'Inventory service', status: 'draft', releaseContext: {scope: {targetEnvironment: 'staging'}}},
  ]} as never);
  const openRelease = vi.fn(), change = vi.fn(), navigate = vi.fn();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: change, onNavigate: navigate, onOpenRelease: openRelease}));
  expect(await screen.findByText('Recent releases')).toBeTruthy();
  const field = screen.getByRole('combobox', {name: 'Search desktop commands'});
  fireEvent.change(field, {target: {value: 'payments'}});
  const option = screen.getByRole('option', {name: 'Open release Payments API'});
  expect(option.textContent).toContain('Version 3 · production · submitted');
  expect(screen.queryByRole('option', {name: 'Open release Inventory service'})).toBeNull();
  fireEvent.keyDown(field, {key: 'Enter'});
  expect(openRelease).toHaveBeenCalledExactlyOnceWith({id: 'rel-pay', version: 3});
  expect(navigate).not.toHaveBeenCalled();
  expect(change).toHaveBeenCalledWith(false);
  vi.restoreAllMocks();
});

it('keeps destinations working when releases cannot be loaded', async () => {
  const {desktopClient} = await import('../../../desktop/src/lib/desktopClient');
  vi.spyOn(desktopClient, 'deploymentRequests').mockResolvedValue({ok: false, error: 'unavailable'} as never);
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: vi.fn(), onOpenRelease: vi.fn()}));
  expect(await screen.findByText('Releases could not be loaded. Destinations still work.')).toBeTruthy();
  expect(screen.getByRole('option', {name: 'Open Deployments'})).toBeTruthy();
  vi.restoreAllMocks();
});

it('lists what needs you first and opens the exact filtered list', async () => {
  const {takeNavigationIntent} = await import('../../../desktop/src/lib/navigationIntent');
  const navigate = vi.fn(), change = vi.fn();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: change, onNavigate: navigate, needsYou: {approvals: 2, failedRuns: 1, tickets: 0, items: []}}));
  const options = screen.getAllByRole('option');
  expect(options[0].getAttribute('aria-label')).toBe('1 failed deploy in the last day');
  expect(options[1].getAttribute('aria-label')).toBe('2 approvals waiting on you');
  expect(screen.queryByRole('option', {name: /ticket assigned/})).toBeNull();
  fireEvent.click(options[1]);
  expect(navigate).toHaveBeenCalledWith('deployment-requests');
  expect(takeNavigationIntent("deployment-requests")).toEqual({view: 'deployment-requests', filter: 'approvals_waiting'});
});

it('opens the Changes tab and finds cockpit-only admin pages such as the Auditor Room',async()=>{
 const shell=await import('@tauri-apps/plugin-shell');
 const navigate=vi.fn(),close=vi.fn();
 render(createElement(WorkspaceCommands,{open:true,onOpenChange:close,onNavigate:navigate}));
 const search=screen.getByRole('combobox');
 fireEvent.change(search,{target:{value:'production changes'}});
 const changes=screen.getByRole('option',{name:'Open Changes'});
 expect(changes.getAttribute('aria-keyshortcuts')).toBe('Meta+3 Control+3');
 fireEvent.click(changes);
 expect(navigate).toHaveBeenCalledWith('changes');
 fireEvent.change(search,{target:{value:'auditor room'}});
 expect(screen.queryByRole('option',{name:'Insights in the web cockpit'})).toBeNull();
 const audit=screen.getByRole('option',{name:'Audit & Security in the web cockpit'});
 fireEvent.click(audit);
 expect(vi.mocked(shell.open)).toHaveBeenCalledWith(expect.stringMatching(/\/control\/audit-security$/));
 fireEvent.change(search,{target:{value:'runner'}});
 expect(screen.getByRole('option',{name:'Runners in the web cockpit'})).toBeTruthy();
});
