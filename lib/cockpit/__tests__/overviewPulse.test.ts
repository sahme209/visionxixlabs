/** @vitest-environment jsdom */
import { cleanup, render, screen, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, expect, it } from 'vitest';
import { OverviewPulse } from '@/components/cockpit/OverviewPulse';
afterEach(() => cleanup());
const run = (id: string, tone: 'ok' | 'bad' | 'neutral') => ({ id, tone, outcome: tone, environment: 'Production', at: '2026-12-01T00:00:00Z' });
it('draws each card from its data and links to the page behind it', () => {
  render(createElement(OverviewPulse, { runs: [run('a', 'ok'), run('b', 'ok'), run('c', 'bad'), run('d', 'neutral')], review: { agentActions: 2, policyChanges: 1, firewallWarnings: 0 }, checks: { blocking: 4, failingLatest: 1, frozen: 0 }, workspace: { members: 3, activeIntegrations: 5, environments: 2, alerts: 1 } }));
  const pulse = within(screen.getByLabelText('Workspace pulse'));
  expect(pulse.getByText('Recent deployments').nextElementSibling?.textContent).toBe('67%succeeded');
  expect(pulse.getByText('2 of 3 finished runs succeeded · last 4')).toBeTruthy();
  expect(pulse.getByText('Waiting for review').nextElementSibling?.textContent).toBe('3');
  expect(pulse.getByText('2 agent actions')).toBeTruthy();
  expect(pulse.getByText('1 failed on the latest run')).toBeTruthy();
  expect(pulse.getByRole('link', { name: 'Open runs' }).getAttribute('href')).toBe('/control/runs');
  expect(pulse.getByRole('link', { name: 'Open approvals and governance' }).getAttribute('href')).toBe('/control/governance');
  expect(pulse.getByRole('link', { name: 'Open deployment checks' }).getAttribute('href')).toBe('/control/checks');
  expect(pulse.getByRole('link', { name: 'Open integrations' }).getAttribute('href')).toBe('/control/integrations');
});
it('never turns an unread value into zero', () => {
  render(createElement(OverviewPulse, { runs: null, review: null, checks: null, workspace: null }));
  expect(screen.getAllByText('Unavailable')).toHaveLength(4);
  expect(screen.queryByText('0')).toBeNull();
});
