/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { RunsPulse, runsPulseSummary } from '@/components/cockpit/RunsPulse';
import { PipelineRunMap } from '@/components/cockpit/PipelineRunMap';
import type { RunListItem, RunNodeStatus } from '@/lib/pipelineRuns/runGraph';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const run = (id: number, status: RunNodeStatus, workflowName = 'CI'): RunListItem => ({ id, title: `Commit ${id}`, workflowName, runNumber: id, status, branch: 'main', event: 'push', createdAt: '2026-12-05T10:00:00Z', url: null });
// Newest first, as GitHub returns them.
const runs = [run(9, 'running', 'Release'), run(8, 'waiting', 'Deploy'), run(7, 'failed'), run(6, 'success'), run(5, 'waiting', 'Deploy'), run(4, 'success'), run(3, 'cancelled'), run(2, 'success')];

it('summarises loaded runs: rate over finished runs only, live, failed and waiting', () => {
  const s = runsPulseSummary(runs);
  expect([s.total, s.finished, s.succeeded, s.rate]).toEqual([8, 4, 3, 75]);
  expect(s.live.map((r) => r.id)).toEqual([9]);
  expect(s.failed.map((r) => r.id)).toEqual([7]);
  expect(s.waiting.map((r) => r.id)).toEqual([8, 5]);
  expect(runsPulseSummary([run(1, 'running')]).rate).toBeNull();
});

it('each card opens the run it points at on the map, and marks the open one', () => {
  const onOpen = vi.fn();
  render(createElement(RunsPulse, { runs, selectedId: 7, onOpen }));
  const pulse = within(screen.getByLabelText('Runs summary'));
  expect(pulse.getByText('Recent runs').nextElementSibling?.textContent).toBe('75%succeeded');
  expect(pulse.getByText('3 of 4 finished runs succeeded · last 8')).toBeTruthy();
  fireEvent.click(pulse.getByRole('button', { name: 'Open the newest run, Release #9' }));
  fireEvent.click(pulse.getByRole('button', { name: 'Open the newest run in progress, Release #9' }));
  fireEvent.click(pulse.getByRole('button', { name: 'Open the latest failed run, CI #7' }));
  fireEvent.click(pulse.getByRole('button', { name: 'Open the run waiting longest for approval, Deploy #5' }));
  expect(onOpen.mock.calls.map(([id]) => id)).toEqual([9, 9, 7, 5]);
  expect(pulse.getByRole('button', { name: 'Open the latest failed run, CI #7' }).getAttribute('aria-pressed')).toBe('true');
});

it('cards with nothing to open stay static instead of offering a dead button', () => {
  render(createElement(RunsPulse, { runs: [run(1, 'success')], selectedId: 1, onOpen: vi.fn() }));
  const pulse = within(screen.getByLabelText('Runs summary'));
  expect(pulse.getAllByRole('button')).toHaveLength(1);
  expect(pulse.getByText('No failures in the loaded runs')).toBeTruthy();
  expect(pulse.getByText('Nothing running right now')).toBeTruthy();
});

it('shows a shaped loading placeholder, then a guided empty state when no repository is connected', async () => {
  let resolve: (v: unknown) => void = () => {};
  vi.stubGlobal('fetch', vi.fn(() => new Promise((r) => { resolve = r; })));
  render(createElement(PipelineRunMap, { canDecide: false }));
  expect(screen.getByRole('status').textContent).toContain('Loading runs…');
  resolve({ json: async () => ({ ok: true, data: { repositories: [], repository: null, runs: [] } }) });
  await waitFor(() => expect(screen.getByText('No repositories connected yet')).toBeTruthy());
  expect(screen.getByRole('link', { name: 'Connect GitHub in Integrations' }).getAttribute('href')).toBe('/control/integrations');
});

it('asks the server to choose from context with the remembered repository, and retries a failed load', async () => {
  localStorage.setItem('v19.runs.repository', 'acme/api');
  const fetchMock = vi.fn()
    .mockResolvedValueOnce({ json: async () => ({ ok: false, error: 'github_unavailable' }) })
    .mockResolvedValueOnce({ json: async () => ({ ok: true, data: { repositories: ['acme/web'], repository: 'acme/web', runs: [] } }) });
  vi.stubGlobal('fetch', fetchMock);
  render(createElement(PipelineRunMap, { canDecide: false }));
  expect(String(fetchMock.mock.calls[0][0])).toBe('/api/control/pipeline-runs?preferred=acme%2Fapi');
  fireEvent.click(await screen.findByRole('button', { name: 'Try again' }));
  await waitFor(() => expect(screen.getByText('acme/web')).toBeTruthy());
  expect(screen.queryByRole('combobox')).toBeNull();
  localStorage.removeItem('v19.runs.repository');
});
