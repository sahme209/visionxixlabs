/** @vitest-environment jsdom */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ ctx: vi.fn(), findMany: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: (to: string) => { throw new Error(`redirect:${to}`); } }));
vi.mock('@/lib/auth/currentContext', () => ({ currentContext: m.ctx }));
vi.mock('@/lib/db', () => ({ prisma: { aiCallLog: { findMany: m.findMany } } }));
import AiCallsPage from '../calls/page';

const row = (over: object) => ({ id: Math.random().toString(36), organizationId: 'o', engineName: 'council_voter', model: 'claude', outcome: 'ok', errorMessage: null, latencyMs: 120, promptTokens: 10, completionTokens: 5, totalTokens: 15, startedAt: new Date('2026-12-05T10:00:00Z'), ...over });
beforeEach(() => { m.ctx.mockResolvedValue({ isAuthenticated: true, organizationId: 'o', userId: 'u', roles: ['operator'] }); });
afterEach(cleanup);

it('shows this workspace calls with engine health and never invents missing tokens', async () => {
  m.findMany.mockResolvedValue([row({}), row({ outcome: 'error', errorMessage: 'rate limited', promptTokens: null })]);
  render(await AiCallsPage({ searchParams: Promise.resolve({}) }));
  expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { organizationId: 'o' } }));
  const summary = within(screen.getByLabelText('AI call summary'));
  expect(summary.getByText('Succeeded').nextElementSibling?.textContent).toBe('50%');
  expect(summary.getByText('Errors and timeouts').nextElementSibling?.textContent).toBe('1');
  expect(screen.getByRole('cell', { name: 'Not reported' })).toBeTruthy();
  expect(screen.getByText('Failed')).toBeTruthy();
  expect(screen.getByText('rate limited')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Council voter' }).getAttribute('href')).toBe('/control/ai-agents/calls?engine=council_voter');
});

it('filters by engine and ignores a malformed engine name', async () => {
  m.findMany.mockImplementation(async (args: { where: { engineName?: string } }) => (args.where.engineName ? [] : [row({ engineName: 'deploy_risk' })]));
  render(await AiCallsPage({ searchParams: Promise.resolve({ engine: 'council_voter' }) }));
  expect(m.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { engineName: 'council_voter', organizationId: 'o' } }));
  expect(screen.getByText('No AI calls recorded for this feature yet.')).toBeTruthy();
  // Other engines stay listed so the filter can be switched without clearing it first.
  expect(screen.getByRole('link', { name: 'Deploy risk' })).toBeTruthy();
  m.findMany.mockReset();
  m.findMany.mockResolvedValue([]);
  cleanup();
  render(await AiCallsPage({ searchParams: Promise.resolve({ engine: "x' OR 1" }) }));
  expect(m.findMany).toHaveBeenLastCalledWith(expect.objectContaining({ where: { organizationId: 'o' } }));
});

it('says when the log cannot be read instead of showing zero', async () => {
  m.findMany.mockRejectedValue(new Error('down'));
  render(await AiCallsPage({ searchParams: Promise.resolve({}) }));
  expect(screen.getByRole('alert').textContent).toMatch(/could not be read/);
  expect(screen.queryByLabelText('AI call summary')).toBeNull();
});
