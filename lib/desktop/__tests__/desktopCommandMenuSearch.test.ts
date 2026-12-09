/** @vitest-environment jsdom */
import {createElement} from 'react';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import {WorkspaceCommands, commandAge} from '../../../desktop/src/components/WorkspaceCommands';
import {desktopClient} from '../../../desktop/src/lib/desktopClient';
import {matchesWords, readRecentCommands, rememberCommand, RECENT_COMMANDS_KEY} from '../../../desktop/src/lib/commandSearch';
import {takeNavigationIntent} from '../../../desktop/src/lib/navigationIntent';

const execution = (id: string, createdAt: string, status = 'completed', conclusion: string | null = 'success') => ({
  id, environmentId: 'env_1', repositoryFullName: 'acme/payments', sourceRef: id === 'exec_new' ? 'main' : 'release/2', sourceKind: null, sourceCommitSha: null,
  branchPolicyId: null, pullRequestUrl: null, workflowRunId: null, workflowUrl: null, source: 'v19', status, conclusion, rollbackStatus: 'none',
  lastObservedAt: null, completedAt: null, createdAt, updatedAt: createdAt,
});

beforeEach(() => {
  vi.spyOn(desktopClient, 'listDeploymentExecutions').mockResolvedValue({ok: true, data: {executions: [
    execution('exec_old', '2026-12-04T10:00:00Z'),
    execution('exec_new', '2026-12-05T10:00:00Z', 'completed', 'failure'),
  ]}} as never);
});
afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks(); takeNavigationIntent('deployment-requests'); });

it('matches every typed word in any order', () => {
  expect(matchesWords('Deployments: Runs running runs workflow', 'runs deploy')).toBe(true);
  expect(matchesWords('Deployments: Runs', 'runs tickets')).toBe(false);
  expect(matchesWords('anything', '   ')).toBe(true);
});

it('remembers at most five destinations, newest first, without duplicates', () => {
  for (const key of ['agent', 'tickets', 'docs', 'settings', 'axiom-bot', 'tickets']) rememberCommand(key);
  expect(readRecentCommands()).toEqual(['tickets', 'axiom-bot', 'settings', 'docs', 'agent']);
  localStorage.setItem(RECENT_COMMANDS_KEY, '{not json');
  expect(readRecentCommands()).toEqual([]);
});

it('finds a destination from words in any order', () => {
  const navigate = vi.fn();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: navigate}));
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'runs deployments'}});
  expect(screen.getByRole('option', {name: 'Deployments: Runs'})).toBeTruthy();
});

it('shows recently opened destinations first when nothing is typed', () => {
  const navigate = vi.fn();
  const first = render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: navigate}));
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'settings'}});
  fireEvent.keyDown(screen.getByRole('combobox'), {key: 'Enter'});
  expect(navigate).toHaveBeenCalledWith('settings');
  first.unmount();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: navigate}));
  const options = within(screen.getByRole('listbox')).getAllByRole('option');
  expect(options[0].getAttribute('aria-label')).toBe('Open settings');
  expect(screen.getByText('Recent')).toBeTruthy();
});

it('lists recent runs newest first and opens the exact run', async () => {
  const navigate = vi.fn(), close = vi.fn();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: close, onNavigate: navigate}));
  await waitFor(() => expect(screen.getByRole('option', {name: 'Open run acme/payments · main'})).toBeTruthy());
  expect(screen.getByText('Recent runs')).toBeTruthy();
  const runOptions = screen.getAllByRole('option').filter(option => option.id.startsWith('desktop-command-run-'));
  expect(runOptions.map(option => option.id)).toEqual(['desktop-command-run-exec_new', 'desktop-command-run-exec_old']);
  fireEvent.click(runOptions[0]);
  expect(navigate).toHaveBeenCalledExactlyOnceWith('deployment-requests');
  expect(takeNavigationIntent('deployment-requests')).toEqual({view: 'deployment-requests', filter: 'run', runId: 'exec_new'});
  expect(close).toHaveBeenCalledWith(false);
  expect(readRecentCommands()).toEqual([]);
});

it('searches runs by repository, branch and result', async () => {
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: vi.fn()}));
  await waitFor(() => expect(screen.getByRole('option', {name: 'Open run acme/payments · main'})).toBeTruthy());
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'payments failure'}});
  expect(screen.getByRole('option', {name: 'Open run acme/payments · main'})).toBeTruthy();
  expect(screen.queryByRole('option', {name: 'Open run acme/payments · release/2'})).toBeNull();
  expect(screen.getByText('Runs')).toBeTruthy();
});

it('says when runs cannot be read and keeps destinations working', async () => {
  vi.spyOn(desktopClient, 'listDeploymentExecutions').mockResolvedValue({ok: false, error: 'offline'} as never);
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: vi.fn()}));
  await waitFor(() => expect(screen.getByText('Runs could not be loaded. Destinations still work.')).toBeTruthy());
  expect(screen.getByRole('option', {name: 'Open Agent'})).toBeTruthy();
});

it('formats run ages', () => {
  const now = Date.parse('2026-12-05T12:00:00Z');
  expect(commandAge('2026-12-05T11:59:30Z', now)).toBe('just now');
  expect(commandAge('2026-12-05T11:45:00Z', now)).toBe('15 min ago');
  expect(commandAge('2026-12-05T09:00:00Z', now)).toBe('3 h ago');
  expect(commandAge('bad', now)).toBe('');
});

it('finds a Settings section by its words and opens that exact section', () => {
  const onOpenSettings = vi.fn(), onOpenChange = vi.fn();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange, onNavigate: vi.fn(), onOpenSettings}));
  expect(screen.queryByRole('option', {name: /^Settings: /})).toBeNull();
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'legal hold'}});
  const option = screen.getByRole('option', {name: 'Settings: Audit'});
  expect(option.textContent).toContain('Settings → Team & security → Audit');
  fireEvent.click(option);
  expect(onOpenSettings).toHaveBeenCalledWith('audit');
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

it('lists no Settings sections when the app cannot open them', () => {
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: vi.fn()}));
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'audit'}});
  expect(screen.queryByRole('option', {name: /^Settings: /})).toBeNull();
});

it('offers actions that open the exact screen where the work starts', () => {
  const navigate = vi.fn();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: navigate}));
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'ship'}});
  fireEvent.click(screen.getByRole('option', {name: 'Start a deploy'}));
  expect(navigate).toHaveBeenCalledWith('deployment-requests');
  expect(takeNavigationIntent('deployment-requests')).toEqual({view: 'deployment-requests', filter: 'deploy'});
});

// Mac re-test 0.1.43: typing "rollback" offered change requests first and nothing that rolls back.
it('puts the action named by the search first: rollback opens the rollback on Deploy', () => {
  const navigate = vi.fn();
  render(createElement(WorkspaceCommands, {open: true, onOpenChange: vi.fn(), onNavigate: navigate}));
  fireEvent.change(screen.getByRole('combobox'), {target: {value: 'rollback'}});
  const options = within(screen.getByRole('listbox')).getAllByRole('option');
  expect(options[0].getAttribute('aria-label')).toBe('Roll back a deployment');
  fireEvent.keyDown(screen.getByRole('combobox'), {key: 'Enter'});
  expect(navigate).toHaveBeenCalledWith('deployment-requests');
  expect(takeNavigationIntent('deployment-requests')).toEqual({view: 'deployment-requests', filter: 'deploy'});
});
