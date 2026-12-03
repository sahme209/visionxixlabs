/** @vitest-environment jsdom */
import {createElement} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen} from '@testing-library/react';
import ManifestoPage,{metadata as manifestoMetadata} from '../../manifesto/page';
import EnterpriseReadinessPage from '../../enterprise-readiness/page';
vi.mock('@/components/motion/SectionRail',()=>({SectionRail:()=>null}));
vi.mock('framer-motion',async()=>{const React=await import('react');const cache=new Map();return{useReducedMotion:()=>true,motion:new Proxy({},{get:(_,tag:string)=>{if(!cache.has(tag))cache.set(tag,({children,initial,animate,whileInView,viewport,transition,...props}:Record<string,unknown>)=>React.createElement(tag,props,children as React.ReactNode));return cache.get(tag)}})}});
vi.mock('next/link',()=>({default:({children,href}:{children:React.ReactNode;href:string})=>createElement('a',{href},children)}));
afterEach(cleanup);
it('mounted manifesto distinguishes design principles from universal runtime, audit and credential guarantees',()=>{
 render(createElement(ManifestoPage));
 expect(document.body.textContent).toMatch(/approval rules decide who can approve what/i);
 expect(document.body.textContent).toMatch(/external input, current permissions and actual outcomes still need validation/i);
 expect(document.body.textContent).toMatch(/not signatures on every action or tamper prevention/i);
 expect(document.body.textContent).toMatch(/some integrations retain encrypted, context-bound credentials/i);
 expect(document.body.textContent).not.toMatch(/every change we propose passes|sha-256-signed|production accounts cap at one|we don't store credentials|trust scales linearly/i);
 expect(manifestoMetadata.description).not.toMatch(/audit-immutable/i);
});
it('mounted enterprise inventory separates source scope from verified delivery and installer availability',()=>{
 render(createElement(EnterpriseReadinessPage));
 expect(screen.getByRole('heading',{name:'In place today'})).toBeDefined();
 expect(screen.getByRole('heading',{name:'Not offered yet'})).toBeDefined();
 expect(document.body.textContent).toMatch(/No SOC 2 report or ISO 27001 certificate/i);
 expect(document.body.textContent).toMatch(/direct Windows installers are not Authenticode-signed/i);
 expect(document.body.textContent).not.toMatch(/released governance boundary|install the current signed release/i);
});
