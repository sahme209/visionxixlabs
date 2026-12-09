/** @vitest-environment jsdom */
import {createElement as h} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen} from '@testing-library/react';
import {AgentModeMenu,placeModeMenu} from '../../../desktop/src/components/AgentModeMenu';
afterEach(cleanup);
const modes=[{id:'build',label:'Build',description:'b'},{id:'plan',label:'Plan',description:'p'},{id:'inspect',label:'Inspect',description:'i'}];
it('opens upward when there is room above the button',()=>{
 expect(placeModeMenu({top:650,bottom:680,left:400},900)).toEqual({left:400,bottom:258,maxHeight:638});
});
it('opens downward when the button sits near the top, and never wider than the window',()=>{
 expect(placeModeMenu({top:120,bottom:150,left:1200},900,1300)).toEqual({left:992,top:158,maxHeight:738});
});
it('renders the menu outside any scrolling box so no option is cut off, and choosing still works',()=>{
 const onChange=vi.fn();
 const view=render(h('div',{style:{overflow:'auto',maxHeight:'40px'},'data-testid':'clip'},h(AgentModeMenu,{modes,value:'inspect',onChange})));
 fireEvent.click(screen.getByRole('button',{name:'Mode: Inspect'}));
 const menu=screen.getByRole('menu',{name:'Agent mode'});
 expect(view.getByTestId('clip').contains(menu)).toBe(false);
 expect(document.body.contains(menu)).toBe(true);
 expect(menu.style.position).toBe('fixed');
 fireEvent.mouseDown(screen.getByRole('menuitemradio',{name:/Plan/}));
 fireEvent.click(screen.getByRole('menuitemradio',{name:/Plan/}));
 expect(onChange).toHaveBeenCalledWith('plan');
 expect(screen.queryByRole('menu')).toBeNull();
});
it('closes on a press outside the button and the menu',()=>{
 render(h('div',null,h(AgentModeMenu,{modes,value:'build',onChange:()=>{}}),h('button',null,'Elsewhere')));
 fireEvent.click(screen.getByRole('button',{name:'Mode: Build'}));
 fireEvent.mouseDown(screen.getByRole('button',{name:'Elsewhere'}));
 expect(screen.queryByRole('menu')).toBeNull();
});
