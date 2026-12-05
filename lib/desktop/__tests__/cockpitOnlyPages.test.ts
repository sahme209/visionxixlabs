import {readFileSync,existsSync} from 'node:fs';
import {expect,it} from 'vitest';
import {COCKPIT_PAGE_PLACEMENT,COCKPIT_ONLY_PAGES,COCKPIT_SETUP_PAGES} from '../../../desktop/src/lib/cockpitParity';

const nav=[...readFileSync('components/cockpit/cockpitNavigation.ts','utf8').matchAll(/href: "(\/(?:control|account)[a-z/-]*)"/g)].map(m=>m[1]);
const placed=COCKPIT_PAGE_PLACEMENT as Record<string,{placement:string;desktop?:string}>;

it('reads the real cockpit navigation',()=>{
 expect(nav.length).toBeGreaterThanOrEqual(25);
 expect(nav).toContain('/control/changes');
});
it('places every cockpit page: shared with a named desktop screen, or linked from desktop Settings',()=>{
 for(const path of nav) expect(placed[path],`${path} is not placed in desktop/src/lib/cockpitParity.ts`).toBeDefined();
 for(const [path,entry] of Object.entries(placed)) if(entry.placement==='both') expect(entry.desktop,path).toBeTruthy();
});
it('links only real cockpit pages',()=>{
 for(const path of Object.keys(placed)) expect(nav.includes(path),`${path} is not in the cockpit navigation any more`).toBe(true);
 for(const page of [...COCKPIT_ONLY_PAGES,...COCKPIT_SETUP_PAGES]) expect(existsSync(`app${page.path}/page.tsx`),page.path).toBe(true);
 expect(COCKPIT_ONLY_PAGES.length).toBeGreaterThanOrEqual(5);
});
it('keeps the parity matrix document in step with the placement list',()=>{
 const doc=readFileSync('docs/product/desktop-cockpit-parity.md','utf8');
 for(const path of Object.keys(placed)) expect(doc.includes(`\`${path}\``),`${path} missing from docs/product/desktop-cockpit-parity.md`).toBe(true);
});
it('desktop Settings shows the cockpit-only list and opens pages on the connected server, not a fixed host',()=>{
 const settings=readFileSync('desktop/src/views/SettingsView.tsx','utf8');
 expect(settings).toContain('[...COCKPIT_ONLY_PAGES, ...COCKPIT_SETUP_PAGES].map');
 expect(settings).not.toContain('WEB_BASE');
});
