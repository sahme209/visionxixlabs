/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { BranchDeployRulesPanel } from '@/components/cockpit/BranchDeployRulesPanel';

const board = (canManage: boolean, policies: unknown[] = []) => ({ ok: true, data: { canManage, policies,
  repositories: [{ id: 'r1', displayName: 'bank/core' }],
  environments: [{ id: 'stg', name: 'Staging', tier: 'stage' }, { id: 'prod', name: 'Production', tier: 'prod' }] } });
const rule = { id: 'bp1', repositoryId: 'r1', environmentId: 'prod', branchPattern: 'main', enabled: true, priority: 100, requireReleaseTag: false, requireCodeowners: false, requirePrLink: true, requireChangeTicket: false, requireTestsPassing: true, requirePromotionFromEnvironmentId: 'stg', requiredCheckNames: ['build'] };
const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows each rule in plain words with what a deploy must show', async () => {
  fetchMock.mockResolvedValue(json(board(true, [rule])));
  render(createElement(BranchDeployRulesPanel));
  expect(await screen.findByText('Needs: Merged pull request · Tests passing · Promoted from Staging · Checks: build')).toBeTruthy();
  expect(screen.getByText('production')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Remove rule main to Production' })).toBeTruthy();
});

it('members see the rules but no edit controls', async () => {
  fetchMock.mockResolvedValue(json(board(false, [rule])));
  render(createElement(BranchDeployRulesPanel));
  await screen.findByText(/Needs:/);
  expect(screen.queryByRole('button', { name: /Remove rule/ })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Add a rule' })).toBeNull();
  expect(screen.getByText(/Owners and admins add and remove rules/)).toBeTruthy();
});

it('flags repositories whose production deploys are refused for lack of a rule', async () => {
  fetchMock.mockResolvedValue(json(board(true)));
  render(createElement(BranchDeployRulesPanel));
  const note = await screen.findByRole('note');
  expect(note.textContent).toContain('Production deploys are refused for this repository until a rule is added');
  expect(note.textContent).toContain('bank/core → Production');
  cleanup();
  fetchMock.mockResolvedValue(json(board(true, [rule])));
  render(createElement(BranchDeployRulesPanel));
  await screen.findByText(/Needs:/);
  expect(screen.queryByRole('note')).toBeNull();
});

it('locks the production minimum in the form and explains a server refusal', async () => {
  fetchMock.mockResolvedValueOnce(json(board(true)));
  render(createElement(BranchDeployRulesPanel));
  fireEvent.click(await screen.findByRole('button', { name: 'Add a rule' }));
  expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('r1');
  fireEvent.change(screen.getByLabelText('Branch pattern'), { target: { value: 'main' } });
  fireEvent.change(screen.getByLabelText('Deploys to'), { target: { value: 'prod' } });
  const pr = screen.getByRole('checkbox', { name: /Merged pull request/ }) as HTMLInputElement;
  expect(pr.checked && pr.disabled).toBe(true);
  expect((screen.getByLabelText('Promoted from') as HTMLSelectElement).required).toBe(true);
  expect(screen.getByText(/Production rules always require/)).toBeTruthy();

  fireEvent.change(screen.getByLabelText('Promoted from'), { target: { value: 'stg' } });
  fetchMock.mockResolvedValueOnce(json({ ok: false, error: 'governance_configuration_mutation_unavailable' }, 409));
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/paused while Governance is enrolled/);
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toMatchObject({ repositoryId: 'r1', environmentId: 'prod', requirePrLink: true, requireTestsPassing: true, requirePromotionFromEnvironmentId: 'stg' });

  fetchMock.mockResolvedValueOnce(json({ ok: true, data: { id: 'bp2' } }, 201)).mockResolvedValueOnce(json(board(true, [rule])));
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
  await waitFor(() => expect(screen.queryByRole('form', { name: 'New branch deploy rule' })).toBeNull());
});

it('says when rules could not be read instead of showing an empty list', async () => {
  fetchMock.mockResolvedValue(json({ ok: false, error: 'branch_policies_unavailable' }, 503));
  render(createElement(BranchDeployRulesPanel));
  expect(await screen.findByText(/could not be read/)).toBeTruthy();
  expect(screen.queryByText(/No branch deploy rules yet/)).toBeNull();
});
