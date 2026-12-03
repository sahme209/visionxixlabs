// @vitest-environment jsdom
import {createElement} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
// Shared account navigation and animated sample scenes have their own behavior;
// these tests exercise Product's public guidance and the demo insertion boundary.
vi.mock('@/components/Navigation',()=>({Navigation:()=>null}));
vi.mock('@/components/Footer',()=>({Footer:()=>null}));
vi.mock('@/components/marketing/CinematicAxiomDemo',()=>({CinematicAxiomDemo:()=>createElement('button',null,'Sample playback')}));
import Page from '../page';
afterEach(cleanup);
it('offers actionable next steps to setup, review, integrations, demo and downloads',()=>{
 render(createElement(Page));
 for(const href of ['/docs/getting-started','/docs/approval-workflow','/integrations','/demo','/download']) {
  expect(screen.getAllByRole('link').some(link=>link.getAttribute('href')===href)).toBe(true);
 }
});
// Governance is a live cockpit page now; the page must still claim no certification.
it('claims no certification or real-account connection in its previews',()=>{
 render(createElement(Page));
 expect(document.body.textContent).not.toMatch(/SOC 2 (certified|compliant|tested)|certified by/i);
 expect(screen.getByText(/Nothing in this preview connects to a real account/)).toBeDefined();
});
it('labels the scripted preview before interaction and separates it from release evidence',()=>{
 render(createElement(Page));
 const label=screen.getByRole('heading',{name:/scripted interactive preview/i});
 expect(label.compareDocumentPosition(screen.getByRole('button',{name:'Sample playback'}))&Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
 expect(screen.getByText(/Sample data illustrates the workflow/)).toBeDefined();
 expect(document.body.textContent).not.toMatch(/never executes a write by itself|two members and ten|included at every tier/i);
});
