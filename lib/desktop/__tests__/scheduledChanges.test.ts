// @vitest-environment jsdom
import {createElement} from 'react';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {afterEach,expect,it,vi} from 'vitest';
import {ScheduledChanges,scheduledChanges} from '../../../desktop/src/components/ScheduledChanges';
import type {DeploymentRequestSummary} from '../../tauri/deploymentRequestSummary';

afterEach(cleanup);
const NOW = Date.parse('2026-12-05T12:00:00.000Z');
function change(id: string, status: string, start?: string, end?: string, ready = true): DeploymentRequestSummary {
  return {id, version: 1, title: `Change ${id}`, status, releaseContext: {
    window: start && end ? {startUtc: start, endUtc: end, displayTimeZone: 'UTC'} : undefined,
    scope: {targetEnvironment: 'production'},
    readiness: {approvalDecision: ready ? 'ready_for_human_approval' : 'blocked', blockers: ready ? [] : ['Rollback plan missing']},
  }} as unknown as DeploymentRequestSummary;
}

it('keeps only submitted changes whose window has not ended, soonest first', () => {
  const list = scheduledChanges([
    change('later', 'submitted', '2026-12-07T10:00:00Z', '2026-12-07T11:00:00Z'),
    change('open', 'submitted', '2026-12-05T11:00:00Z', '2026-12-05T13:00:00Z'),
    change('ended', 'submitted', '2026-12-04T10:00:00Z', '2026-12-04T11:00:00Z'),
    change('draft', 'draft', '2026-12-06T10:00:00Z', '2026-12-06T11:00:00Z'),
    change('nowindow', 'submitted'),
  ], NOW);
  expect(list.map(item => item.request.id)).toEqual(['open', 'later']);
  expect(list.map(item => item.open)).toEqual([true, false]);
});

it('offers Deploy in window only while the window is open, and says what still needs attention', () => {
  const onDeploy = vi.fn();
  render(createElement(ScheduledChanges, {now: NOW, loading: false, loadError: false, onDeploy, requests: [
    change('open', 'submitted', '2026-12-05T11:00:00Z', '2026-12-05T13:00:00Z'),
    change('later', 'submitted', '2026-12-07T10:00:00Z', '2026-12-07T11:00:00Z', false),
  ]}));
  const list = screen.getByRole('list', {name: 'Scheduled changes, soonest first'});
  const [open, later] = within(list).getAllByRole('listitem');
  expect(open.textContent).toContain('Window open · closes in 1 h');
  expect(later.textContent).toContain('Opens in 46 h');
  expect(later.textContent).toContain('Needs attention: Rollback plan missing');
  expect(within(later).getByRole<HTMLButtonElement>('button', {name: 'Deploy in window: Change later'}).disabled).toBe(true);
  fireEvent.click(within(open).getByRole('button', {name: 'Deploy in window: Change open'}));
  expect(onDeploy).toHaveBeenCalledTimes(1);
  expect(onDeploy.mock.calls[0][0].id).toBe('open');
});

it('points to Tickets → Change requests when nothing is scheduled, and never guesses after a failed read', () => {
  const onOpenChanges = vi.fn();
  const view = render(createElement(ScheduledChanges, {now: NOW, loading: false, loadError: false, onOpenChanges, requests: []}));
  expect(screen.getByRole('status').textContent).toContain('Tickets → Change requests');
  fireEvent.click(screen.getByRole('button', {name: 'Open change requests'}));
  expect(onOpenChanges).toHaveBeenCalled();
  view.unmount();
  render(createElement(ScheduledChanges, {now: NOW, loading: false, loadError: true, requests: []}));
  expect(screen.getByRole('alert').textContent).toContain("couldn't be loaded");
  expect(screen.queryByRole('status')).toBeNull();
});
