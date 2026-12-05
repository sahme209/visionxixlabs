/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const push = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
import { CockpitCommandMenu, RECENT_COMMANDS_STORAGE_KEY, readRecentCommands, runCommands } from '@/components/cockpit/CockpitCommandMenu';
import type { RunListItem } from '@/lib/pipelineRuns/runGraph';

const run = (id: number, status: RunListItem['status'], branch = 'main'): RunListItem => ({ id, title: `Commit ${id}`, workflowName: 'CI', runNumber: id, status, branch, event: 'push', createdAt: '2026-12-05T10:00:00Z', url: null });
const listResponse = (runs: RunListItem[]) => ({ json: async () => ({ ok: true, data: { repositories: ['acme/app'], repository: 'acme/app', runs } }) });

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => listResponse([run(12, 'failed'), run(11, 'success', 'feature/login'), run(10, 'running'), run(9, 'success')]))); });
afterEach(() => { cleanup(); push.mockClear(); localStorage.clear(); vi.unstubAllGlobals(); });

it('turns runs into commands that open the exact run', () => {
  const [first] = runCommands('acme/app', [run(12, 'failed')]);
  expect(first).toMatchObject({ kind: 'open', group: 'Runs', label: 'CI #12 · main', tone: 'bad', href: '/control/runs?repository=acme%2Fapp&run=12' });
  expect(first.description.startsWith('Failed')).toBe(true);
  expect(runCommands(null, [run(1, 'success')])).toEqual([]);
});

it('shows the three newest runs and opens one on the Runs page', async () => {
  render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1 }));
  const group = await screen.findByRole('group', { name: 'Recent runs' });
  const options = within(group).getAllByRole('option');
  expect(options.map(option => option.textContent)).toEqual([expect.stringContaining('CI #12'), expect.stringContaining('CI #11'), expect.stringContaining('CI #10')]);
  fireEvent.click(options[0]);
  expect(push).toHaveBeenCalledWith('/control/runs?repository=acme%2Fapp&run=12');
  expect(readRecentCommands()).toEqual([]);
});

it('finds a run by branch and result', async () => {
  render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1 }));
  await screen.findByRole('group', { name: 'Recent runs' });
  fireEvent.change(screen.getByRole('combobox', { name: 'Search cockpit commands' }), { target: { value: 'login succeeded' } });
  const group = screen.getByRole('group', { name: 'Runs' });
  expect(within(group).getAllByRole('option')).toHaveLength(1);
  expect(within(group).getByRole('option', { name: /CI #11 · feature\/login/ })).toBeTruthy();
});

it('says when runs cannot be read and keeps pages working', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ ok: false, error: 'github_unavailable' }) })));
  render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1 }));
  await waitFor(() => expect(screen.getByText('Runs could not be loaded. Pages and actions still work.')).toBeTruthy());
  expect(screen.getByRole('group', { name: 'Go to' })).toBeTruthy();
});

it('remembers pages opened from the menu and lists them first next time', () => {
  const first = render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1 }));
  fireEvent.change(screen.getByRole('combobox', { name: 'Search cockpit commands' }), { target: { value: 'api key' } });
  fireEvent.click(within(screen.getByRole('group', { name: 'Do' })).getByRole('option', { name: /Create an API key/ }));
  expect(readRecentCommands()).toEqual(['do-key']);
  first.unmount();
  render(createElement(CockpitCommandMenu, { onSignOut: vi.fn(), openRequest: 1 }));
  const recent = screen.getByRole('group', { name: 'Recent' });
  expect(within(recent).getByRole('option', { name: /Create an API key/ }).getAttribute('aria-selected')).toBe('true');
  expect(within(screen.getByRole('group', { name: 'Do' })).queryByRole('option', { name: /Create an API key/ })).toBeNull();
  localStorage.setItem(RECENT_COMMANDS_STORAGE_KEY, '[1, "x"]');
  expect(readRecentCommands()).toEqual(['x']);
});
