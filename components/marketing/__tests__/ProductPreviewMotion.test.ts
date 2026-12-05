/** @vitest-environment jsdom */
import {createElement} from 'react';
import {act,cleanup,render,screen} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {AxiomPublicHero} from '../AxiomPublicHero';
import {IntegrationConnectionsScene} from '../IntegrationConnectionsScene';
import {publicCatalogEntries} from '@/lib/integrations/publicIntegrationCatalog';
let observers:Array<{callback:IntersectionObserverCallback;disconnect:ReturnType<typeof vi.fn>}>;
let mediaListeners:Set<()=>void>,reduced:boolean,hidden:boolean;
let intervals:ReturnType<typeof vi.spyOn>;
const oldHidden=Object.getOwnPropertyDescriptor(document,'hidden');
beforeEach(()=>{
 vi.useFakeTimers();intervals=vi.spyOn(window,"setInterval");observers=[];mediaListeners=new Set();reduced=false;hidden=false;
 Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
 vi.stubGlobal('matchMedia',vi.fn(()=>({get matches(){return reduced},addEventListener:(_name:string,fn:()=>void)=>mediaListeners.add(fn),removeEventListener:(_name:string,fn:()=>void)=>mediaListeners.delete(fn)})));
 vi.stubGlobal('IntersectionObserver',class{disconnect=vi.fn();constructor(callback:IntersectionObserverCallback){observers.push({callback,disconnect:this.disconnect})}observe(){}unobserve(){}});
});
afterEach(()=>{cleanup();vi.restoreAllMocks();vi.useRealTimers();vi.unstubAllGlobals();if(oldHidden)Object.defineProperty(document,'hidden',oldHidden);else delete (document as {hidden?:boolean}).hidden});
const demo=()=>document.querySelector('.v19demo')!;
const steps=()=>document.querySelectorAll('.v19demo-step').length;
function notify(visible=true,index=0){expect(observers.length).toBeGreaterThan(0);act(()=>observers[index].callback([{isIntersecting:visible,intersectionRatio:visible?1:0} as IntersectionObserverEntry],{} as IntersectionObserver))}
const advance=(ms:number)=>act(()=>vi.advanceTimersByTime(ms));
it('types the sample Agent session once on entry, then settles with every step shown',()=>{
 render(createElement(AxiomPublicHero));notify();expect(demo().getAttribute('data-playing')).toBe('true');advance(2400);
 expect(steps()).toBeGreaterThan(0);expect(steps()).toBeLessThan(6);
 advance(6000);expect(steps()).toBe(6);expect(demo().getAttribute('data-playing')).toBe('false');
 expect(vi.getTimerCount()).toBe(0);notify(false);notify();expect(demo().getAttribute('data-playing')).toBe('false');
});
it('runs no request while playing or when the visitor approves',()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);render(createElement(AxiomPublicHero));notify();advance(1200);
 act(()=>screen.getByRole('button',{name:'Agent'}).click());expect(steps()).toBe(6);
 act(()=>screen.getByRole('button',{name:'Request approval'}).click());
 act(()=>screen.getByRole('button',{name:'Open in Deployments'}).click());
 act(()=>screen.getByRole('button',{name:'Approve as Sam (you)'}).click());
 expect(screen.getByText(/a different owner or admin must approve it/)).toBeTruthy();
 act(()=>screen.getByRole('button',{name:/Approve as Priya Shah/}).click());advance(1500);
 expect(screen.getByText(/Healthy · receipt recorded/)).toBeTruthy();expect(fetch).not.toHaveBeenCalled();
});
it('pauses when outside the viewport and resumes only the remaining finite session',()=>{
 render(createElement(AxiomPublicHero));notify();advance(2400);notify(false);const shown=steps();advance(8000);
 expect(steps()).toBe(shown);expect(vi.getTimerCount()).toBe(0);notify();advance(8000);expect(steps()).toBe(6);
});
it('stops on page hiding and does not spend animation time in the background',()=>{
 render(createElement(AxiomPublicHero));notify();advance(2400);hidden=true;act(()=>document.dispatchEvent(new Event('visibilitychange')));
 const shown=steps();advance(8000);expect(steps()).toBe(shown);
 hidden=false;act(()=>document.dispatchEvent(new Event('visibilitychange')));advance(8000);expect(steps()).toBe(6);
});
it('keeps reduced-motion and unsupported observers fully static and readable',()=>{
 reduced=true;render(createElement(AxiomPublicHero));expect(steps()).toBe(6);expect(intervals).not.toHaveBeenCalled();
 cleanup();reduced=false;vi.stubGlobal('IntersectionObserver',undefined);render(createElement(AxiomPublicHero));
 expect(steps()).toBe(6);expect(intervals).not.toHaveBeenCalled();
});
it('settles immediately if reduced motion is requested during the session',()=>{
 render(createElement(AxiomPublicHero));notify();advance(1800);reduced=true;act(()=>mediaListeners.forEach(fn=>fn()));
 expect(steps()).toBe(6);expect(vi.getTimerCount()).toBe(0);
});
it('cleans the clock/listeners/observer and ignores late callbacks after unmount',()=>{
 const view=render(createElement(AxiomPublicHero));notify();view.unmount();expect(vi.getTimerCount()).toBe(0);expect(mediaListeners.size).toBe(0);expect(observers[0].disconnect).toHaveBeenCalled();
 notify();expect(vi.getTimerCount()).toBe(0);
});

it('keeps the decorative integration marquee hidden from assistive navigation, inert and free of JS clocks',()=>{
 const fetch=vi.fn();vi.stubGlobal('fetch',fetch);render(createElement(IntegrationConnectionsScene,{entries:publicCatalogEntries()}));
 const scene=document.querySelector('.integration-connections-scene')!;
 expect(scene.getAttribute('aria-hidden')).toBe('true');expect(scene.querySelector('a,button,input')).toBeNull();
 expect(scene.querySelectorAll('.integration-marquee')).toHaveLength(2);
 expect(intervals).not.toHaveBeenCalled();expect(vi.getTimerCount()).toBe(0);expect(fetch).not.toHaveBeenCalled();
});
it('shows every catalog logo once per loop copy so the marquee never runs empty',()=>{
 render(createElement(IntegrationConnectionsScene,{entries:publicCatalogEntries()}));
 const n=publicCatalogEntries().length;
 expect(document.querySelectorAll('.integration-logo-tile[data-copy="0"]')).toHaveLength(n);
 expect(document.querySelectorAll('.integration-logo-tile[data-copy="1"]')).toHaveLength(n);
});
