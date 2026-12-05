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
