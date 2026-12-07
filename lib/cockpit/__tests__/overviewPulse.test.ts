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
  // The most urgent waiting kind opens the exact section where it is decided; each kind links to its own.
  expect(pulse.getByRole('link', { name: 'Open agent actions' }).getAttribute('href')).toBe('/control/governance#pending-approvals-heading');
  expect(pulse.getByRole('link', { name: '1 policy change' }).getAttribute('href')).toBe('/control/governance#policy-as-code-heading');
  expect(pulse.getByRole('link', { name: 'Open deployment checks' }).getAttribute('href')).toBe('/control/checks');
  expect(pulse.getByRole('link', { name: 'Open integrations' }).getAttribute('href')).toBe('/control/integrations');
});
it('never turns an unread value into zero', () => {
  render(createElement(OverviewPulse, { runs: null, review: null, checks: null, workspace: null }));
  expect(screen.getAllByText('Unavailable')).toHaveLength(4);
  expect(screen.queryByText('0')).toBeNull();
});
import { GovernanceGates } from '@/components/cockpit/GovernanceGates';
it('draws governance as gates that open the section that decides or changes them', () => {
  render(createElement(GovernanceGates, { gates: [
    { id: 'e1', name: 'Dev', tier: 'dev', approvals: 0, group: null, waiting: [] },
    { id: 'e2', name: 'Staging', tier: 'staging', approvals: 1, group: null, waiting: [] },
    { id: 'e3', name: 'Production', tier: 'prod', approvals: 2, group: 'Change board', waiting: [{ id: 'd1', label: 'web', approvals: 1, required: 2 }] },
  ], risks: { high: 1, medium: 0, low: 2 }, gateway: 0 }));
  const path = within(screen.getByLabelText('Release path and its gates'));
  expect(path.getByText('4 decisions are waiting')).toBeTruthy();
  expect(path.getByText('1/2')).toBeTruthy();
  expect(path.getByRole('link', { name: 'Production: 2 approvals · Change board, 1 waiting' }).getAttribute('href')).toBe('#deploy-approvals-heading');
  expect(path.getByRole('link', { name: 'Staging: 1 approval · owners and admins' }).getAttribute('href')).toBe('#environment-approvals-heading');
  expect(path.getByRole('link', { name: 'Agent actions (3)' }).getAttribute('href')).toBe('#pending-approvals-heading');
});
it('says when a production gate asks for no approval, and when there are no environments yet', () => {
  const { unmount } = render(createElement(GovernanceGates, { gates: [{ id: 'e3', name: 'Production', tier: 'prod', approvals: 0, group: null, waiting: [] }], risks: { high: 0, medium: 0, low: 0 }, gateway: 0 }));
  expect(screen.getByText('Nothing is waiting for a decision')).toBeTruthy();
  expect(screen.getByText(/A production gate is open/)).toBeTruthy();
  unmount();
  render(createElement(GovernanceGates, { gates: [], risks: { high: 0, medium: 0, low: 0 }, gateway: 0 }));
  expect(screen.getByText(/No environments yet/)).toBeTruthy();
  expect(screen.queryByRole('list', { name: 'Environment gates' })).toBeNull();
});
