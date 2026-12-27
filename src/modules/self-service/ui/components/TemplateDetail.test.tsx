import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DetectionResult, InstallTemplate } from '../../types';
import { TemplateDetail } from './TemplateDetail';

const mockTemplate: InstallTemplate = {
  id: 'uptime-kuma',
  name: 'Uptime Kuma',
  description: 'Self-hosted monitoring tool with status pages.',
  category: 'monitoring',
  icon: 'toString',
  tags: ['monitoring'],
  installMethods: [
    {
      id: 'docker',
      label: 'Docker Compose',
      executionMethod: 'docker-compose',
      recommended: true,
    },
  ],
  defaultPipeline: ['preflight'],
  detection: [{ method: 'docker-container', value: 'uptime-kuma' }],
  configSchema: [],
  version: '1.23.0',
};

const mockDetection: DetectionResult[] = [
  { method: 'docker-container', installed: true, version: '1.23.0', details: 'Running container' },
];

describe('TemplateDetail', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows server errors with retry and recovers cleanly', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: 'Template service unavailable' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ template: mockTemplate, detection: mockDetection }),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<TemplateDetail templateId="uptime-kuma" onBack={vi.fn()} onInstall={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Template service unavailable');

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('heading', { name: 'Uptime Kuma' })).toBeInTheDocument();
    expect(screen.getByText('Installed (1.23.0)')).toBeInTheDocument();
    expect(screen.getByText('Recommended')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('rejects malformed response payloads instead of crashing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({ template: null, detection: null }),
      })
    );

    render(<TemplateDetail templateId="uptime-kuma" onBack={vi.fn()} onInstall={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid template response');
  });

  it('ignores stale responses when templateId changes', async () => {
    const firstResponse: { resolve: ((value: unknown) => void) | null } = { resolve: null };
    const secondTemplate: InstallTemplate = {
      ...mockTemplate,
      id: 'grafana',
      name: 'Grafana',
    };

    const fetchMock = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            firstResponse.resolve = resolve;
          })
      )
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ template: secondTemplate, detection: [] }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const { rerender } = render(
      <TemplateDetail templateId="uptime-kuma" onBack={vi.fn()} onInstall={vi.fn()} />
    );

    rerender(<TemplateDetail templateId="grafana" onBack={vi.fn()} onInstall={vi.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Grafana' })).toBeInTheDocument();

    firstResponse.resolve?.({
      ok: true,
      json: async () => ({ template: mockTemplate, detection: mockDetection }),
    });

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Grafana' })).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Uptime Kuma' })).toBeNull();
    });
  });
});
