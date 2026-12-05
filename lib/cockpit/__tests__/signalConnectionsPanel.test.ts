/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
const refresh = vi.fn();
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
import { SignalConnectionsPanel } from '@/components/cockpit/SignalConnectionsPanel';

const json = (body: unknown, status = 200) => ({ ok: status < 400, status, json: async () => body }) as Response;
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => { fetchMock = vi.fn(); vi.stubGlobal('fetch', fetchMock); refresh.mockReset(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('lists connected tools; members get no controls', () => {
  render(createElement(SignalConnectionsPanel, { connected: [{ provider: 'datadog', lastValidated: 'today' }], canManage: false }));
  expect(screen.getByText('Datadog')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Disconnect Datadog' })).toBeNull();
  expect(screen.queryByLabelText('Connect a tool')).toBeNull();
  expect(screen.getByText(/Owners and admins connect tools/)).toBeTruthy();
});

it('connects a tool with the same form as desktop, sending to the cockpit route and clearing the secret', async () => {
  render(createElement(SignalConnectionsPanel, { connected: [], canManage: true }));
  fireEvent.change(screen.getByLabelText('Connect a tool'), { target: { value: 'sentry' } });
  const form = within(await screen.findByRole('form', { name: 'Connect Sentry' }));
  fireEvent.change(form.getByLabelText('Organization slug'), { target: { value: 'acme' } });
  fireEvent.change(form.getByLabelText('Project slug'), { target: { value: 'web' } });
  fireEvent.change(form.getByLabelText('Token (project:read, event:read)'), { target: { value: 'sntrys_bad' } });
  fetchMock.mockResolvedValueOnce(json({ ok: false, error: 'sentry_connection_failed' }, 400));
  fireEvent.click(form.getByRole('button', { name: 'Connect read-only' }));
  expect((await screen.findByRole('alert')).textContent).toMatch(/Sentry didn't accept these details/);
  const [url, init] = fetchMock.mock.calls[0];
  expect(url).toBe('/api/control/signals/sentry/connection');
  expect(JSON.parse(init.body)).toEqual({ org: 'acme', project: 'web', region: 'us', token: 'sntrys_bad' });
  await waitFor(() => expect((form.getByLabelText('Token (project:read, event:read)') as HTMLInputElement).value).toBe(''));
  expect((form.getByLabelText('Organization slug') as HTMLInputElement).value).toBe('acme');

  fireEvent.change(form.getByLabelText('Token (project:read, event:read)'), { target: { value: 'sntrys_good' } });
  fetchMock.mockResolvedValueOnce(json({ ok: true, data: { inventoryCount: 7 } }));
  fireEvent.click(form.getByRole('button', { name: 'Connect read-only' }));
  expect((await screen.findByRole('status')).textContent).toBe('Sentry connected. 7 found on the first read.');
  expect(refresh).toHaveBeenCalled();
});

it('replacing a key pre-fills saved settings but never a secret, and disconnect calls DELETE', async () => {
  fetchMock.mockResolvedValueOnce(json({ ok: true, data: { settings: { site: 'datadoghq.eu', tag: 'service:checkout' } } }));
  render(createElement(SignalConnectionsPanel, { connected: [{ provider: 'datadog', lastValidated: 'today' }], canManage: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Replace key' }));
  const form = within(await screen.findByRole('form', { name: 'Connect Datadog' }));
  await waitFor(() => expect((form.getByLabelText('Monitor tag') as HTMLInputElement).value).toBe('service:checkout'));
  expect((form.getByLabelText('API key') as HTMLInputElement).value).toBe('');
  fireEvent.click(form.getByRole('button', { name: 'Cancel' }));
  fetchMock.mockResolvedValueOnce(json({ ok: true }));
  fireEvent.click(screen.getByRole('button', { name: 'Disconnect Datadog' }));
  expect((await screen.findByRole('status')).textContent).toBe('Datadog disconnected.');
  expect(fetchMock.mock.calls[1]).toEqual(['/api/control/signals/datadog/connection', { method: 'DELETE' }]);
});
