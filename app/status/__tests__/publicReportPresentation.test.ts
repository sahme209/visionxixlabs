// @vitest-environment jsdom
import {createElement} from 'react';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,render,screen,within} from '@testing-library/react';
const {build}=vi.hoisted(()=>({build:vi.fn()}));
vi.mock('@/lib/status/publicStatusBuilder',async()=>({...(await vi.importActual<typeof import('@/lib/status/publicStatusBuilder')>('@/lib/status/publicStatusBuilder')),buildPublicStatus:build}));
vi.mock('@/components/Navigation',()=>({Navigation:()=>null}));
vi.mock('@/components/Footer',()=>({Footer:()=>null}));
vi.mock('next/navigation',()=>({useRouter:()=>({refresh:()=>{}})}));
vi.mock('next/link',()=>({default:({href,children,...props}:any)=>createElement('a',{...props,href},children)}));
import StatusPage from '../page';
afterEach(()=>{cleanup();vi.clearAllMocks();});
it.each([
 // Some components here don't read operational, so an operational verdict must not claim "All systems operational".
 ['operational','Services operational'],
 ['degraded','Partial degradation'],
 ['down','Major outage'],
 ['unknown','Status unknown'],
] as const)('preserves the report verdict %s and independent component evidence',async(overall,label)=>{
 const components=[
  {id:'store',label:'Store',verdict:'unknown',detail:'The store could not be queried.'},
  {id:'notifications',label:'Notifications',verdict:'down',detail:'The reported sends failed.'},
  {id:'scheduler',label:'Scheduler',verdict:'operational',detail:'The scheduler check passed.'},
 ];
 build.mockResolvedValue({generatedAt:'2026-11-14T20:00:00.000Z',overall,components});
 render(await StatusPage());
 expect(build).toHaveBeenCalledTimes(1);
 expect(screen.getByRole('heading',{level:1,name:label})).toBeDefined();
 expect(screen.getByRole('heading',{level:2,name:'Components'})).toBeDefined();
 const rows=screen.getAllByRole('article');
 expect(rows).toHaveLength(3);
 // Rows are listed by urgency (down, then not checked, then operational), each with its own evidence.
 const byUrgency=[components[1],components[0],components[2]];
 byUrgency.forEach((component,index)=>{
  expect(within(rows[index]).getByRole('heading',{level:3,name:component.label})).toBeDefined();
  expect(within(rows[index]).getByText(({operational:'Operational',degraded:'Degraded',down:'Down',unknown:'Not checked'} as Record<string,string>)[component.verdict])).toBeDefined();
  expect(within(rows[index]).getByText(component.detail)).toBeDefined();
 });
 expect(document.querySelector('time')?.dateTime).toBe('2026-11-14T20:00:00.000Z');
 expect(screen.getByRole('link',{name:'/api/status'}).getAttribute('href')).toBe('/api/status');
 expect(screen.getByRole('link',{name:'Docs'}).getAttribute('href')).toBe('/docs/surfaces');
 expect(screen.getByRole('link',{name:'Pricing'}).getAttribute('href')).toBe('/plans');
 expect(screen.getByRole('link',{name:"What's new"}).getAttribute('href')).toBe('/changelog');
});

it('says all systems operational only when every component reads operational, and explains an unknown informational one',async()=>{
 build.mockResolvedValue({generatedAt:'2026-11-14T20:00:00.000Z',overall:'operational',components:[{id:'billing_plane',label:'Billing',verdict:'operational',detail:'Billing tables reachable.'}]});
 render(await StatusPage());
 expect(screen.getByRole('heading',{level:1,name:'All systems operational'})).toBeDefined();
 cleanup();
 build.mockResolvedValue({generatedAt:'2026-11-14T20:00:00.000Z',overall:'operational',components:[{id:'billing_plane',label:'Billing',verdict:'operational',detail:'Billing tables reachable.'},{id:'autonomy_loop',label:'Agent activity',verdict:'unknown',detail:'No decision was recorded in the last 24 hours.',informational:true}]});
 render(await StatusPage());
 expect(screen.queryByRole('heading',{level:1,name:'All systems operational'})).toBeNull();
 expect(screen.getByRole('heading',{level:1,name:'Services operational'})).toBeDefined();
 expect(screen.getByText(/Agent activity has no recent data/)).toBeDefined();
 expect(screen.getByText(/doesn.t count toward the overall status/)).toBeDefined();
});
