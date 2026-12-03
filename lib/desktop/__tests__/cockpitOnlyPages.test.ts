import {readFileSync,existsSync} from 'node:fs';
import {expect,it} from 'vitest';
const settings=readFileSync('desktop/src/views/SettingsView.tsx','utf8');
const listed=[...settings.slice(settings.indexOf('export const COCKPIT_ONLY_PAGES'),settings.indexOf('] as const;',settings.indexOf('export const COCKPIT_ONLY_PAGES'))).matchAll(/path: "(\/control\/[a-z-]+)"/g)].map(m=>m[1]);
it('links only real cockpit pages from desktop Settings',()=>{
 expect(listed.length).toBeGreaterThanOrEqual(8);
 for(const path of listed) expect(existsSync(`app${path}/page.tsx`),path).toBe(true);
});
it('lists every cockpit sidebar page the desktop app does not otherwise reach',()=>{
 const shell=readFileSync('components/cockpit/CockpitShell.tsx','utf8');
 const nav=[...shell.matchAll(/href: "(\/control\/[a-z-]+)"/g)].map(m=>m[1]);
 // Pages with a desktop screen of their own (same feature, desktop name in brackets).
 const desktopScreens=new Set(['/control/governance','/control/runs','/control/tickets','/control/checks','/control/runbooks','/control/tenants','/control/ai-agents','/control/airflow','/control/integrations','/control/plugins','/control/members','/control/usage-billing','/control/audit-security','/control/api-keys','/control/settings']);
 for(const path of nav) expect(desktopScreens.has(path)||listed.includes(path),path).toBe(true);
});
