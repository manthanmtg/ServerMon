import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import CreateInstanceWizard from './CreateInstanceWizard';

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  global.fetch = fetchMock as unknown as typeof fetch;
});

const renderWizard = () =>
  render(<CreateInstanceWizard open onOpenChange={() => {}} onCompleted={() => {}} />);

describe('CreateInstanceWizard', () => {
  it('walks mode → identity → container → review and submits deploy', async () => {
    fetchMock
      .mockResolvedValueOnce(
        jsonResponse({ instance: { id: 'inst-1', apiKey: 'newkey123', name: 'Waha', slug: 'waha' } }, 201)
      )
      .mockResolvedValue(jsonResponse({ accepted: true }, 202));
    renderWizard();

    fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.change(screen.getByLabelText(/host port/i), { target: { value: '3001' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.click(screen.getByRole('button', { name: /create & deploy/i }));

    await waitFor(() => expect(screen.getByText(/newkey123/)).toBeInTheDocument());
    const createCall = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/instances'));
    expect(createCall).toBeDefined();
    expect(JSON.parse(createCall![1].body as string)).toEqual({
      mode: 'deploy', name: 'Waha', port: 3001, bindAll: false, notes: '',
    });
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]).includes('/instances/inst-1/deploy'))
    ).toBe(true);
  });

  it('keeps connect mode available', () => {
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: /connect existing/i }));
    expect(screen.getByLabelText(/instance name/i)).toBeInTheDocument();
  });

  it('shows deploy failure status', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ instance: { id: 'inst-1', apiKey: 'k' } }, 201))
      .mockResolvedValue(jsonResponse({ accepted: true }, 202))
      .mockResolvedValue(
        jsonResponse({
          instances: [{ id: 'inst-1', name: 'Waha', slug: 'waha', enabled: true, apiKeyMasked: 'x',
            deployment: { managed: true, status: 'failed' }, lastHealthAt: null, lastHealthy: false,
            lastError: null, createdAt: '', updatedAt: '', baseUrl: 'http://x' }],
        })
      );
    renderWizard();
    fireEvent.click(screen.getByRole('button', { name: /deploy new container/i }));
    fireEvent.change(screen.getByLabelText(/instance name/i), { target: { value: 'Waha' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.change(screen.getByLabelText(/host port/i), { target: { value: '3001' } });
    fireEvent.click(screen.getByRole('button', { name: /^next$/i }));
    fireEvent.click(screen.getByRole('button', { name: /create & deploy/i }));
    await waitFor(() => expect(screen.getByText(/deploy failed/i)).toBeInTheDocument());
  });
});
