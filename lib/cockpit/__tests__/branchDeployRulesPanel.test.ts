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

it('adds a rule and explains a refused production rule', async () => {
  fetchMock.mockResolvedValueOnce(json(board(true)));
  render(createElement(BranchDeployRulesPanel));
  fireEvent.click(await screen.findByRole('button', { name: 'Add a rule' }));
  fireEvent.change(screen.getByLabelText('Repository'), { target: { value: 'r1' } });
  fireEvent.change(screen.getByLabelText('Branch pattern'), { target: { value: 'main' } });
  fireEvent.change(screen.getByLabelText('Deploys to'), { target: { value: 'prod' } });
  expect(screen.getByText(/Production rules must require/)).toBeTruthy();
  fetchMock.mockResolvedValueOnce(json({ ok: false, error: 'production_policy_controls_required' }, 409));
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/merged pull request, passing tests and promotion/);
  const sent = JSON.parse(fetchMock.mock.calls[1][1].body);
  expect(sent).toMatchObject({ repositoryId: 'r1', environmentId: 'prod', branchPattern: 'main', requirePrLink: true, requireTestsPassing: true });

  fireEvent.change(screen.getByLabelText('Promoted from'), { target: { value: 'stg' } });
  fetchMock.mockResolvedValueOnce(json({ ok: true, data: { id: 'bp2' } }, 201)).mockResolvedValueOnce(json(board(true, [rule])));
  fireEvent.click(screen.getByRole('button', { name: 'Add rule' }));
  await waitFor(() => expect(screen.queryByRole('form', { name: 'New branch deploy rule' })).toBeNull());
  expect(JSON.parse(fetchMock.mock.calls[2][1].body).requirePromotionFromEnvironmentId).toBe('stg');
});

it('says when rules could not be read instead of showing an empty list', async () => {
  fetchMock.mockResolvedValue(json({ ok: false, error: 'branch_policies_unavailable' }, 503));
  render(createElement(BranchDeployRulesPanel));
  expect(await screen.findByText(/could not be read/)).toBeTruthy();
  expect(screen.queryByText(/No branch deploy rules yet/)).toBeNull();
});
