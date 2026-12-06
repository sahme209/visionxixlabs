/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
import { CockpitCommandMenu } from '@/components/cockpit/CockpitCommandMenu';
afterEach(() => { cleanup(); push.mockClear(); });
it('puts live review items first and opens the exact section that decides them', () => {
  render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1, review: [{ key: 'deployApprovals', count: 2, label: '2 deploy approvals waiting', href: '/control/governance' }] }));
  const needs = screen.getByRole('group', { name: 'Needs you' });
  const option = within(needs).getByRole('option', { name: /2 deploy approvals waiting/ });
  expect(option.getAttribute('aria-selected')).toBe('true');
  fireEvent.click(option);
  expect(push).toHaveBeenCalledWith('/control/governance#deploy-approvals-heading');
});
it('finds common jobs by what people call them', () => {
  render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1 }));
  expect(screen.queryByRole('group', { name: 'Needs you' })).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Search cockpit commands' }), { target: { value: 'approver' } });
  const doGroup = screen.getByRole('group', { name: 'Do' });
  fireEvent.click(within(doGroup).getByRole('option', { name: /Invite a teammate/ }));
  expect(push).toHaveBeenCalledWith('/control/members');
});
it('opens the exact section inside a page, and lists sections only once something is typed', () => {
  render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1 }));
  expect(screen.queryByRole('group', { name: 'Sections' })).toBeNull();
  fireEvent.change(screen.getByRole('combobox', { name: 'Search cockpit commands' }), { target: { value: 'legal hold' } });
  const sections = screen.getByRole('group', { name: 'Sections' });
  const option = within(sections).getByRole('option', { name: /Retention and legal holds/ });
  expect(option.textContent).toContain('Audit & security → Retention and legal holds');
  fireEvent.click(option);
  expect(push).toHaveBeenCalledWith('/control/audit-security#audit-retention-heading');
});
it('keeps every ⌘K section anchor pointing at a heading that still exists', async () => {
  const { readFileSync, readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { COCKPIT_SECTIONS } = await import('@/components/cockpit/cockpitSections');
  const files: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) { const path = join(dir, name); if (statSync(path).isDirectory()) { if (name !== '__tests__') walk(path); } else if (path.endsWith('.tsx')) files.push(path); } };
  walk('app/control'); walk('components/cockpit'); walk('components/billing');
  const source = files.map(file => readFileSync(file, 'utf8')).join('\n');
  const ids = COCKPIT_SECTIONS.map(section => section.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(source, id).toContain(`id="${id}"`);
  for (const section of COCKPIT_SECTIONS) expect(statSync(join('app', section.page.replace(/^\//, ''), 'page.tsx')).isFile(), section.page).toBe(true);
});
