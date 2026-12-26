import { createElement, type ImgHTMLAttributes } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, act, within } from '@testing-library/react';

vi.mock('next/image', () => ({
  default: (props: ImgHTMLAttributes<HTMLImageElement>) =>
    createElement('span', { 'data-next-image-alt': props.alt }),
}));

const mockToast = vi.fn();
vi.mock('@/components/ui/toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

const { mockSearchParams } = vi.hoisted(() => ({
  mockSearchParams: vi.fn(() => new URLSearchParams()),
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => mockSearchParams(),
}));

import AIRunnerPage, {
  deriveLinkedScheduleCounts,
  getScheduleVisualizationScope,
} from './AIRunnerPage';
import type {
  AIRunnerDirectoriesResponse,
  AIRunnerAutoflowDTO,
  AIRunnerProfileDTO,
  AIRunnerPromptDTO,
  AIRunnerPromptTemplateDTO,
  AIRunnerRunDTO,
  AIRunnerRunsResponse,
  AIRunnerScheduleDTO,
  AIRunnerSettingsDTO,
  AIRunnerWorkspaceDTO,
} from '../types';

const mockProfiles: AIRunnerProfileDTO[] = [
  {
    _id: 'profile-1',
    name: 'Codex',
    slug: 'codex',
    agentType: 'codex',
    invocationTemplate: 'codex "$PROMPT"',
    defaultTimeout: 30,
    maxTimeout: 120,
    shell: '/bin/bash',
    requiresTTY: false,
    env: {},
    enabled: true,
    locked: false,
    createdAt: '2026-04-21T00:00:00.000Z',
    updatedAt: '2026-04-21T00:00:00.000Z',
  },
];

const mockPrompts: AIRunnerPromptDTO[] = [
  {
    _id: 'prompt-1',
    name: 'Fix tests',
    content: 'Audit failing tests and patch the root cause.',
    type: 'inline',
    tags: ['tests', 'ci'],
    attachments: [],
    createdAt: '2026-04-21T00:00:00.000Z',
    updatedAt: '2026-04-21T00:00:00.000Z',
  },
  {
    _id: 'prompt-2',
    name: 'Repo prompt',
    content: '/root/repos/ServerMon/prompts/test_adder.md',
    type: 'file-reference',
    tags: ['file'],
    attachments: [],
    createdAt: '2026-04-21T00:00:00.000Z',
    updatedAt: '2026-04-21T00:00:00.000Z',
  },
];

const mockPromptTemplates: AIRunnerPromptTemplateDTO[] = [];
const mockWorkspaces: AIRunnerWorkspaceDTO[] = [];
const mockAutoflows: AIRunnerAutoflowDTO[] = [];
const mockSchedules: AIRunnerScheduleDTO[] = [];
const mockRuns: AIRunnerRunsResponse = { runs: [], total: 0 };
const mockActiveRuns: AIRunnerRunDTO[] = [];
const mockDirectories: AIRunnerDirectoriesResponse = { directories: ['/root/repos/ServerMon'] };
const mockCreatedAutoflow: AIRunnerAutoflowDTO = {
  _id: 'autoflow-created',
  name: 'One shot',
  mode: 'sequential',
  status: 'running',
  continueOnFailure: false,
  currentIndex: 0,
  items: [
    {
      _id: 'autoflow-item-created',
      name: 'Review patch',
      promptContent: 'Review patch',
      promptType: 'inline',
      agentProfileId: 'profile-1',
      workingDirectory: '/root/repos/ServerMon',
      timeout: 30,
      status: 'pending',
    },
  ],
  startedAt: '2026-04-21T00:00:00.000Z',
  createdAt: '2026-04-21T00:00:00.000Z',
  updatedAt: '2026-04-21T00:00:00.000Z',
};
const mockRunnerSettings: AIRunnerSettingsDTO = {
  schedulesGloballyEnabled: true,
  autoflowMode: 'sequential',
  artifactBaseDir: '/tmp/servermon-ai-runner',
  maxConcurrentRuns: 3,
  mongoRetentionDays: 30,
  artifactRetentionDays: 90,
  defaultArtifactBaseDir: '/tmp/servermon-ai-runner-default',
  defaultMaxConcurrentRuns: 3,
  defaultHistoryRetentionDays: 90,
  historyRetentionDays: 90,
  defaultMongoRetentionDays: 30,
  defaultArtifactRetentionDays: 90,
};
const mockDiagnostics: {
  runtime: {
    kind: 'interactive' | 'systemd' | 'launchd' | 'background';
    serviceManager: 'systemd' | 'launchd' | null;
    scheduleReliability: 'session-bound' | 'reboot-safe' | 'unknown';
    summary: string;
  };
  process: {
    platform: string;
  };
} = {
  runtime: {
    kind: 'systemd',
    serviceManager: 'systemd',
    scheduleReliability: 'reboot-safe',
    summary: 'Managed by systemd.',
  },
  process: {
    platform: 'linux',
  },
};

describe('AIRunnerPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchParams.mockReturnValue(new URLSearchParams());
    mockRunnerSettings.schedulesGloballyEnabled = true;
    mockRunnerSettings.autoflowMode = 'sequential';
    mockRunnerSettings.artifactBaseDir = '/tmp/servermon-ai-runner';
    mockRunnerSettings.maxConcurrentRuns = 3;
    mockRunnerSettings.mongoRetentionDays = 30;
    mockRunnerSettings.artifactRetentionDays = 90;
    global.fetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/modules/ai-runner/prompt-templates')) {
        return Promise.resolve({ ok: true, json: async () => mockPromptTemplates });
      }
      if (url.includes('/api/modules/ai-runner/workspaces')) {
        return Promise.resolve({ ok: true, json: async () => mockWorkspaces });
      }
      if (url.includes('/api/modules/ai-runner/autoflows') && init?.method === 'POST') {
        return Promise.resolve({ ok: true, json: async () => mockCreatedAutoflow });
      }
      if (url.includes('/api/modules/ai-runner/autoflows')) {
        return Promise.resolve({ ok: true, json: async () => mockAutoflows });
      }
      if (url.includes('/api/modules/ai-runner/prompt-attachments/temp')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            attachments: [
              {
                name: 'dropped-image.png',
                contentType: 'image/png',
                size: 4,
                path: '/tmp/servermon-ai-runner-attachments/dropped-image.png',
              },
            ],
          }),
        });
      }
      if (url.includes('/api/modules/ai-runner/profiles')) {
        return Promise.resolve({ ok: true, json: async () => mockProfiles });
      }
      if (url.includes('/api/modules/ai-runner/prompts')) {
        return Promise.resolve({ ok: true, json: async () => mockPrompts });
      }
      if (url.includes('/api/modules/ai-runner/settings')) {
        if (init?.method === 'PATCH') {
          const payload = JSON.parse(String(init.body ?? '{}')) as Partial<AIRunnerSettingsDTO>;
          Object.assign(mockRunnerSettings, payload);
        }
        return Promise.resolve({ ok: true, json: async () => mockRunnerSettings });
      }
      if (url.includes('/api/modules/ai-runner/schedules/bulk-update')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ schedules: mockSchedules, updatedCount: 1 }),
        });
      }
      if (url.includes('/api/modules/ai-runner/schedules')) {
        return Promise.resolve({ ok: true, json: async () => mockSchedules });
      }
      if (url.includes('/api/modules/ai-runner/runs/active')) {
        return Promise.resolve({ ok: true, json: async () => mockActiveRuns });
      }
      if (url.includes('/api/modules/ai-runner/runs/')) {
        const runId = url.split('/api/modules/ai-runner/runs/')[1]?.split(/[/?#]/)[0];
        const run = mockRuns.runs.find((item) => item._id === runId);
        return Promise.resolve({ ok: Boolean(run), json: async () => run ?? {} });
      }
      if (url.includes('/api/modules/ai-runner/runs')) {
        return Promise.resolve({ ok: true, json: async () => mockRuns });
      }
      if (url.includes('/api/modules/ai-runner/directories')) {
        return Promise.resolve({ ok: true, json: async () => mockDirectories });
      }
      if (url.includes('/api/system/diagnostics')) {
        return Promise.resolve({ ok: true, json: async () => mockDiagnostics });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
  });

  it('derives schedule visualization scope without copying unscoped schedules', () => {
    const schedules = [
      {
        _id: 'schedule-1',
        name: 'Nightly Codex',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 30,
        retries: 1,
        cronExpression: '0 2 * * *',
        enabled: true,
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
      {
        _id: 'schedule-2',
        name: 'Nightly Gemini',
        promptId: 'prompt-1',
        agentProfileId: 'profile-2',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 30,
        retries: 1,
        cronExpression: '0 3 * * *',
        enabled: true,
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
    ] satisfies AIRunnerScheduleDTO[];

    const unscoped = getScheduleVisualizationScope({
      profileId: null,
      profileMap: { 'profile-1': mockProfiles[0] },
      schedules,
    });

    expect(unscoped.profile).toBeNull();
    expect(unscoped.schedules).toBe(schedules);

    const scoped = getScheduleVisualizationScope({
      profileId: 'profile-1',
      profileMap: { 'profile-1': mockProfiles[0] },
      schedules,
    });

    expect(scoped.profile).toBe(mockProfiles[0]);
    expect(scoped.schedules).toEqual([schedules[0]]);
  });

  it('derives linked schedule counts in one pass', () => {
    const schedules = [
      {
        _id: 'schedule-1',
        name: 'Nightly Codex',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workspaceId: 'workspace-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 30,
        retries: 1,
        cronExpression: '0 2 * * *',
        enabled: true,
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
      {
        _id: 'schedule-2',
        name: 'Nightly Gemini',
        promptId: 'prompt-1',
        agentProfileId: 'profile-2',
        workspaceId: 'workspace-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 30,
        retries: 1,
        cronExpression: '0 3 * * *',
        enabled: true,
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
      {
        _id: 'schedule-3',
        name: 'Manual Workspace',
        promptId: 'prompt-2',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 30,
        retries: 1,
        cronExpression: '0 4 * * *',
        enabled: true,
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
    ] satisfies AIRunnerScheduleDTO[];

    const counts = deriveLinkedScheduleCounts(schedules);

    expect(counts.prompt['prompt-1']).toBe(2);
    expect(counts.prompt['prompt-2']).toBe(1);
    expect(counts.profile['profile-1']).toBe(2);
    expect(counts.profile['profile-2']).toBe(1);
    expect(counts.workspace['workspace-1']).toBe(2);
    expect(counts.workspace['missing']).toBeUndefined();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens on AutoFlow without a builder heading and separates AutoFlow Runs into its own tab', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    expect(screen.getByLabelText('Flow name')).toBeInTheDocument();
    expect(screen.queryByText('AutoFlow Builder')).not.toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /^AutoFlow Runs$/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /^Run$/i })).not.toBeInTheDocument();
  });

  it('opens the tab requested by the search param', async () => {
    mockSearchParams.mockReturnValue(new URLSearchParams('tab=history'));

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    expect(screen.getByRole('tab', { name: /History/i })).toHaveAttribute('aria-selected', 'true');
  });

  it('keeps the prompts tab focused on a single library surface', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Saved Prompts/i }));
    });

    expect(screen.getByRole('button', { name: /^Create Prompt$/i })).toBeInTheDocument();
    expect(screen.getByText('Library')).toBeInTheDocument();
    expect(screen.queryByText('Selected')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Search')).not.toBeInTheDocument();
  });

  it('can start a one-step AutoFlow from the current draft', async () => {
    const fetchMock = vi.mocked(global.fetch);

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByLabelText('Flow name')).toBeInTheDocument());

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Flow name'), {
        target: { value: 'One shot' },
      });
      fireEvent.change(screen.getByLabelText(/^Prompt$/i), {
        target: { value: 'Review patch' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Run now/i }));
    });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/modules/ai-runner/autoflows',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"items":[{"name":"Review patch"'),
        })
      )
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/modules/ai-runner/autoflows',
      expect.objectContaining({
        body: expect.stringContaining('"workingDirectory":"/root/repos/ServerMon"'),
      })
    );
  });

  it('can load a saved prompt into an AutoFlow step', async () => {
    const fetchMock = vi.mocked(global.fetch);

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByLabelText('Flow name')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'Saved prompt' }));
    fireEvent.change(screen.getByLabelText('Select saved prompt'), {
      target: { value: 'prompt-1' },
    });
    expect(screen.queryByLabelText(/^Prompt$/i)).toBeNull();
    expect(screen.queryByDisplayValue(mockPrompts[0].content)).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Run now/i }));
    });

    await waitFor(() => {
      const createCall = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/modules/ai-runner/autoflows') && init?.method === 'POST'
      );
      expect(createCall).toBeDefined();
      const body = JSON.parse(String(createCall?.[1]?.body ?? '{}'));
      expect(body.items[0]).toMatchObject({
        name: 'Fix tests',
        promptId: 'prompt-1',
      });
      expect(body.items[0]).not.toHaveProperty('promptContent');
    });
  });

  it('keeps drafts per mode, validates variables and includes the final step on keyboard submit', async () => {
    mockPromptTemplates.push({
      ...mockPrompts[0],
      _id: 'report',
      name: 'Report',
      content: '<YOUR_PROMPT> on <DATE> and <DATE>',
    });
    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });
      const prompt = screen.getByLabelText('Prompt');
      fireEvent.change(prompt, { target: { value: 'First' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add step' }));
      const mode = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
      mode('Prompt template');
      fireEvent.change(screen.getByLabelText('Select template'), { target: { value: 'report' } });
      fireEvent.change(screen.getByLabelText('<YOUR_PROMPT>'), {
        target: { value: '$& <DATE>\nline' },
      });
      expect(screen.getByRole('button', { name: 'Run 2 steps' })).toBeDisabled();
      mode('Custom prompt');
      expect(screen.getByLabelText('Prompt')).toHaveValue('');
      mode('Prompt template');
      const date = screen.getByLabelText('<DATE>');
      fireEvent.change(date, { target: { value: 'today' } });
      await act(async () => {
        fireEvent.keyDown(date, { ctrlKey: true, key: 'Enter' });
      });
      const call = vi
        .mocked(global.fetch)
        .mock.calls.find(
          ([url, init]) => String(url).endsWith('/autoflows') && init?.method === 'POST'
        );
      expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
        name: 'First + 1 more',
        startImmediately: true,
        items: [
          { promptContent: 'First' },
          {
            name: 'Report',
            promptContent: '$& <DATE>\nline on today and today',
            template: { id: 'report', variables: { DATE: 'today' } },
          },
        ],
      });
    } finally {
      mockPromptTemplates.length = 0;
    }
  });

  it('expands sequential AutoFlow loop times into named step runs', async () => {
    const fetchMock = vi.mocked(global.fetch);

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByLabelText('Flow name')).toBeInTheDocument());

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Flow name'), {
        target: { value: 'Looped flow' },
      });
      fireEvent.change(screen.getByLabelText('Step name'), {
        target: { value: 'Patch tests' },
      });
      fireEvent.change(screen.getByLabelText(/^Prompt$/i), {
        target: { value: 'Review patch' },
      });
      fireEvent.change(screen.getByLabelText('Loop times'), {
        target: { value: '3' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Run 3 steps/i }));
    });

    await waitFor(() => {
      const createCall = fetchMock.mock.calls.find(
        ([url, init]) =>
          String(url).includes('/api/modules/ai-runner/autoflows') && init?.method === 'POST'
      );
      expect(createCall).toBeDefined();
      const body = JSON.parse(String(createCall?.[1]?.body ?? '{}'));
      expect(body.items.map((item: { name: string }) => item.name)).toEqual([
        'Patch tests - Loop 1',
        'Patch tests - Loop 2',
        'Patch tests - Loop 3',
      ]);
      expect(body.items).toHaveLength(3);
    });
  });

  it('warns when schedules are running from an interactive session', async () => {
    mockDiagnostics.runtime = {
      kind: 'interactive',
      serviceManager: null,
      scheduleReliability: 'session-bound',
      summary: 'Running from an interactive session.',
    };

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      expect(screen.getByText('Schedules are tied to this live session')).toBeInTheDocument();
    } finally {
      mockDiagnostics.runtime = {
        kind: 'systemd',
        serviceManager: 'systemd',
        scheduleReliability: 'reboot-safe',
        summary: 'Managed by systemd.',
      };
    }
  });

  it('defers history runs loading until the history tab is opened', async () => {
    const fetchMock = vi.mocked(global.fetch);

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    expect(
      fetchMock.mock.calls.some(
        ([url]) => typeof url === 'string' && url.includes('/api/modules/ai-runner/runs')
      )
    ).toBe(false);

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /History/i }));
    });

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([url]) => typeof url === 'string' && url.includes('/api/modules/ai-runner/runs')
        )
      ).toBe(true)
    );
  });

  it('keeps prompt actions inline without a separate filter panel', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Saved Prompts/i }));
    });

    expect(screen.getByText('Fix tests')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Run$/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /^Edit$/i }).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: /^Delete$/i }).length).toBeGreaterThan(0);
    expect(screen.queryByText('Search & Filter')).not.toBeInTheDocument();
  });

  it('adds saved prompt attachments from dropped files', async () => {
    const fetchMock = vi.mocked(global.fetch);
    const file = new File(['note'], 'dropped-note.txt', { type: 'text/plain' });

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Saved Prompts/i }));
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Create Prompt$/i }));
    });

    await act(async () => {
      fireEvent.drop(screen.getByRole('region', { name: /Saved prompt attachments/i }), {
        dataTransfer: { files: [file] },
      });
    });

    expect(await screen.findByText('dropped-note.txt')).toBeInTheDocument();

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Prompt drop' } });
      fireEvent.change(screen.getByPlaceholderText(/Ask the agent to review code/i), {
        target: { value: 'Use dropped attachment.' },
      });
      const createButtons = screen.getAllByRole('button', { name: /^Create prompt$/i });
      fireEvent.click(createButtons[createButtons.length - 1]!);
    });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/modules/ai-runner/prompts',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"name":"dropped-note.txt"'),
        })
      )
    );
  });

  it('uploads ad-hoc AutoFlow attachments from dropped files', async () => {
    const fetchMock = vi.mocked(global.fetch);
    const file = new File(['data'], 'dropped-image.png', { type: 'image/png' });

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.drop(screen.getByRole('region', { name: /Ad-hoc prompt attachments/i }), {
        dataTransfer: { files: [file] },
      });
    });

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/modules/ai-runner/prompt-attachments/temp',
        expect.objectContaining({
          method: 'POST',
          body: expect.any(FormData),
        })
      )
    );
    expect(await screen.findByText('dropped-image.png')).toBeInTheDocument();
  });

  it('shows and toggles the global schedule queue button', async () => {
    const fetchMock = vi.mocked(global.fetch);

    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
    });

    expect(screen.getByRole('button', { name: /Global Auto-Queue ON/i })).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Global Auto-Queue ON/i }));
    });

    expect(fetchMock).toHaveBeenCalledWith(
      '/api/modules/ai-runner/settings',
      expect.objectContaining({
        method: 'PATCH',
        body: JSON.stringify({ schedulesGloballyEnabled: false }),
      })
    );

    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Global Auto-Queue OFF/i })).toBeInTheDocument()
    );
    expect(screen.getByText('Global schedule pause is active')).toBeInTheDocument();
  });

  it('keeps import and export controls in settings instead of schedules', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
    });

    expect(screen.queryByRole('button', { name: /Export AI Runner/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Import AI Runner/i })).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
    });

    expect(screen.getByText('Portable Configuration')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export AI Runner/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Import AI Runner/i })).toBeInTheDocument();
  });

  it('keeps schedule visualization out of settings and places create profile in profile list', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
    });

    expect(
      screen.queryByRole('button', { name: /Visualize All Schedules/i })
    ).not.toBeInTheDocument();

    const profileListCard = screen.getByText('Profile List').closest('.overflow-hidden');
    expect(profileListCard).not.toBeNull();
    expect(
      within(profileListCard as HTMLElement).getByRole('button', { name: /Create Profile/i })
    ).toBeInTheDocument();
  });

  it('prefills a separate create form and posts only the editable profile settings', async () => {
    const original = mockProfiles[0];
    const settings = {
      agentType: 'custom' as const,
      invocationTemplate: 'review "$PROMPT"',
      shell: '/bin/zsh',
      defaultTimeout: 15,
      maxTimeout: 90,
      requiresTTY: true,
      enabled: false,
      runAsUser: 'reviewer',
      runAsUserAuthMode: 'passwordless-sudo' as const,
      icon: 'zap',
      env: { MODE: 'review' },
    };
    mockProfiles[0] = { ...original, ...settings, locked: true, lockedAt: original.createdAt };
    mockProfiles.push({ ...original, _id: 'other', name: 'Other', slug: 'codex-copy' });
    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });
      fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
      const duplicate = screen.getByRole('button', { name: 'Duplicate profile Codex' });
      const writes = () =>
        vi
          .mocked(global.fetch)
          .mock.calls.filter(
            ([url, init]) =>
              String(url).includes('/ai-runner/profiles') &&
              ['POST', 'PUT'].includes(init?.method ?? '')
          );
      fireEvent.click(duplicate);
      const dialog = within(screen.getByRole('dialog', { name: 'Create profile' }));
      expect(dialog.getByDisplayValue('codex-copy-2')).toBeVisible();
      expect(dialog.getByDisplayValue(settings.invocationTemplate)).toBeVisible();
      fireEvent.change(dialog.getByDisplayValue('Codex Copy 2'), { target: { value: 'Reviewer' } });
      expect(writes()).toHaveLength(0);
      await act(async () => {
        fireEvent.click(dialog.getByRole('button', { name: 'Create profile' }));
      });
      expect(writes()).toHaveLength(1);
      const [url, request] = writes()[0];
      expect(url).toBe('/api/modules/ai-runner/profiles');
      expect(request?.method).toBe('POST');
      expect(JSON.parse(String(request?.body))).toEqual({
        ...settings,
        name: 'Reviewer',
        slug: 'codex-copy-2',
      });
      expect(screen.getByRole('heading', { name: 'Codex' })).toBeVisible();
    } finally {
      mockProfiles.splice(0, mockProfiles.length, original);
    }
  });

  it('switches from Git Worktree to Temporary Copy and preserves the blocking choice', async () => {
    mockWorkspaces.push({
      _id: 'ws',
      name: 'Example repository',
      path: '/src/example',
      isGitRepo: true,
      gitWorktreesEnabled: true,
      blocking: false,
      enabled: true,
      createdAt: 'now',
      updatedAt: 'now',
    });
    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });
      fireEvent.click(await screen.findByRole('tab', { name: /Settings/i }));
      const card = (await screen.findByText('Example repository')).closest('h3')!.parentElement!
        .parentElement!.parentElement!;
      fireEvent.click(within(card).getByRole('button', { name: /edit/i }));
      const mode = await screen.findByLabelText('Run in');
      expect(screen.getByLabelText('Workspace Path')).toHaveValue('/src/example');
      expect(mode).toHaveValue('worktree');
      fireEvent.change(mode, { target: { value: 'copy' } });
      expect(screen.getByRole('checkbox', { name: /Blocking workspace/i })).not.toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Save Workspace' }));
      await waitFor(() =>
        expect(global.fetch).toHaveBeenCalledWith(
          '/api/modules/ai-runner/workspaces/ws',
          expect.objectContaining({ method: 'PUT' })
        )
      );
      const body = vi
        .mocked(global.fetch)
        .mock.calls.find(([url]) => String(url).endsWith('/workspaces/ws'))?.[1]?.body;
      expect(JSON.parse(String(body))).toMatchObject({
        temporaryCopyEnabled: true,
        gitWorktreesEnabled: false,
        blocking: false,
      });
    } finally {
      mockWorkspaces.length = 0;
    }
  });

  it('keeps settings summary cards on one wide row', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
    });

    const summaryGrid = screen.getByText('Scheduled Profiles').closest('.grid');
    expect(summaryGrid).not.toBeNull();
    expect(summaryGrid).toHaveClass('xl:grid-cols-5');
  });

  it('labels timed profile locks by their unlock countdown', async () => {
    mockProfiles[0] = {
      ...mockProfiles[0]!,
      locked: true,
      lockedAt: new Date(Date.now() - 60_000).toISOString(),
      lockedUntil: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
    };

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
      });

      expect(screen.getByText(/Unlocks in/i)).toBeInTheDocument();
      expect(screen.queryByText(/Locked in/i)).not.toBeInTheDocument();
    } finally {
      mockProfiles[0] = {
        ...mockProfiles[0]!,
        locked: false,
        lockedAt: undefined,
        lockedUntil: undefined,
      };
    }
  });

  it('edits storage and retention settings from the settings tab', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
    });

    expect(screen.getByText('Runtime, Storage & Retention')).toBeInTheDocument();
    expect(screen.getByLabelText('Artifact base directory')).toHaveValue(
      '/tmp/servermon-ai-runner'
    );
    expect(screen.getByLabelText('Max concurrent runs')).toHaveValue(3);
    expect(screen.getByLabelText('Run history retention days')).toHaveValue(90);
    expect(screen.getByLabelText('AI Runner logs retention days')).toHaveValue(30);
    expect(screen.getByLabelText('Artifact retention days')).toHaveValue(90);

    await act(async () => {
      fireEvent.change(screen.getByLabelText('Artifact base directory'), {
        target: { value: '/mnt/ai-runner-artifacts' },
      });
      fireEvent.change(screen.getByLabelText('Max concurrent runs'), {
        target: { value: '5' },
      });
      fireEvent.change(screen.getByLabelText('Run history retention days'), {
        target: { value: '45' },
      });
      fireEvent.change(screen.getByLabelText('AI Runner logs retention days'), {
        target: { value: '14' },
      });
      fireEvent.change(screen.getByLabelText('Artifact retention days'), {
        target: { value: '120' },
      });
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Save Runtime/i }));
    });

    await waitFor(() => {
      const patchCalls = (global.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(
        ([url, init]) =>
          String(url).includes('/api/modules/ai-runner/settings') && init?.method === 'PATCH'
      );
      expect(patchCalls).toContainEqual([
        '/api/modules/ai-runner/settings',
        expect.objectContaining({
          method: 'PATCH',
          body: JSON.stringify({
            artifactBaseDir: '/mnt/ai-runner-artifacts',
            maxConcurrentRuns: 5,
            historyRetentionDays: 45,
            mongoRetentionDays: 14,
            artifactRetentionDays: 120,
          }),
        }),
      ]);
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Reset$/i }));
    });

    expect(screen.getByLabelText('Artifact base directory')).toHaveValue(
      '/tmp/servermon-ai-runner-default'
    );
    expect(screen.getByLabelText('Max concurrent runs')).toHaveValue(3);
    expect(screen.getByLabelText('Run history retention days')).toHaveValue(90);
    expect(screen.getByLabelText('AI Runner logs retention days')).toHaveValue(30);
    expect(screen.getByLabelText('Artifact retention days')).toHaveValue(90);
  });

  it('shows a live countdown and last run label on schedule rows', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-21T09:25:00.000Z'));
    mockSchedules.splice(0, mockSchedules.length, {
      _id: 'schedule-1',
      name: 'LifeOS Improve',
      promptId: 'prompt-1',
      agentProfileId: 'profile-1',
      workingDirectory: '/root/repos/LifeOS',
      timeout: 28,
      retries: 1,
      cronExpression: '30 9 * * *',
      enabled: true,
      lastRunId: 'run-1',
      lastRunStatus: 'completed',
      lastRunAt: '2026-04-21T09:20:00.000Z',
      nextRunTime: '2026-04-21T10:30:00.000Z',
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:00:00.000Z',
    });

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await act(async () => {
        await Promise.resolve();
      });

      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByText('AI Agent Runner')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
      });

      expect(screen.getByText('Last run')).toBeInTheDocument();
      expect(screen.queryByText('Last activity')).not.toBeInTheDocument();
      expect(screen.getByText('in 1h 5m 0s')).toBeInTheDocument();
      expect(screen.getByText('5m ago')).toBeInTheDocument();

      await act(async () => {
        vi.advanceTimersByTime(1000);
      });

      expect(screen.getByText('in 1h 4m 59s')).toBeInTheDocument();

      await act(async () => {
        vi.setSystemTime(new Date('2026-04-21T10:31:00.000Z'));
        vi.advanceTimersByTime(1000);
      });

      expect(screen.getByText('overdue by 1m 1s')).toBeInTheDocument();
    } finally {
      mockSchedules.splice(0, mockSchedules.length);
      mockActiveRuns.splice(0, mockActiveRuns.length);
      vi.useRealTimers();
    }
  });

  it('shows a live run status instead of overdue when the scheduled run is active', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-21T10:31:00.000Z'));
    mockSchedules.splice(0, mockSchedules.length, {
      _id: 'schedule-1',
      name: 'LifeOS Improve',
      promptId: 'prompt-1',
      agentProfileId: 'profile-1',
      workingDirectory: '/root/repos/LifeOS',
      timeout: 28,
      retries: 1,
      cronExpression: '30 9 * * *',
      enabled: true,
      nextRunTime: '2026-04-21T10:30:00.000Z',
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:00:00.000Z',
    });
    mockActiveRuns.splice(0, mockActiveRuns.length, {
      _id: 'run-1',
      scheduleId: 'schedule-1',
      agentProfileId: 'profile-1',
      promptContent: 'Audit failing tests and patch the root cause.',
      workingDirectory: '/root/repos/LifeOS',
      command: 'codex "$PROMPT"',
      status: 'running',
      stdout: '',
      stderr: '',
      rawOutput: '',
      queuedAt: '2026-04-21T10:30:00.000Z',
      startedAt: '2026-04-21T10:30:07.000Z',
      triggeredBy: 'schedule',
    });

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await act(async () => {
        await Promise.resolve();
      });

      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByText('AI Agent Runner')).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
      });

      expect(screen.getAllByText('running now').length).toBeGreaterThan(0);
      expect(screen.queryByText('overdue by 1m 1s')).not.toBeInTheDocument();
    } finally {
      mockSchedules.splice(0, mockSchedules.length);
      mockActiveRuns.splice(0, mockActiveRuns.length);
      vi.useRealTimers();
    }
  });

  it('refreshes history every 5 seconds only while the history tab is open', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.mocked(global.fetch);

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await act(async () => {
        await Promise.resolve();
      });

      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByText('AI Agent Runner')).toBeInTheDocument();

      const runsRequestCountBeforeHistory = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/api/modules/ai-runner/runs?limit=25')
      ).length;
      expect(runsRequestCountBeforeHistory).toBe(0);

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /History/i }));
      });

      await act(async () => {
        await Promise.resolve();
      });

      const runsRequestCountAfterOpen = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/api/modules/ai-runner/runs?limit=25')
      ).length;
      expect(runsRequestCountAfterOpen).toBeGreaterThan(0);

      await act(async () => {
        vi.advanceTimersByTime(5000);
        await Promise.resolve();
      });

      const runsRequestCountAfterPoll = fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.includes('/api/modules/ai-runner/runs?limit=25')
      ).length;
      expect(runsRequestCountAfterPoll).toBeGreaterThan(runsRequestCountAfterOpen);
    } finally {
      vi.useRealTimers();
    }
  });

  it('names AutoFlow runs in history and opens a clicked step there', async () => {
    mockAutoflows.splice(0, mockAutoflows.length, {
      _id: 'autoflow-1',
      name: 'Deploy flow',
      mode: 'sequential',
      status: 'completed',
      continueOnFailure: false,
      currentIndex: 1,
      items: [
        {
          _id: 'autoflow-item-1',
          name: 'Build step',
          promptContent: 'Checkout main, reset code, pull latest changes',
          promptType: 'inline',
          agentProfileId: 'profile-1',
          workingDirectory: '/root/repos/ServerMon',
          timeout: 30,
          status: 'completed',
          runId: 'run-autoflow-1',
        },
      ],
      startedAt: '2026-04-21T00:00:00.000Z',
      finishedAt: '2026-04-21T00:01:00.000Z',
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:01:00.000Z',
    });
    mockRuns.runs.splice(0, mockRuns.runs.length, {
      _id: 'run-autoflow-1',
      autoflowId: 'autoflow-1',
      autoflowItemId: 'autoflow-item-1',
      agentProfileId: 'profile-1',
      promptContent: 'Checkout main, reset code, pull latest changes',
      workingDirectory: '/root/repos/ServerMon',
      command: 'codex "$PROMPT"',
      status: 'completed',
      stdout: '',
      stderr: '',
      rawOutput: '',
      queuedAt: '2026-04-21T00:00:00.000Z',
      startedAt: '2026-04-21T00:00:05.000Z',
      finishedAt: '2026-04-21T00:01:00.000Z',
      triggeredBy: 'autoflow',
    });

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /^AutoFlow Runs$/i }));
      });

      await act(async () => {
        fireEvent.click(screen.getByTitle('Open this step in history'));
      });

      await waitFor(() => expect(screen.getByText('Deploy flow / Build step')).toBeInTheDocument());
      expect(screen.getByText('AutoFlow step: Build step')).toBeInTheDocument();
      expect(screen.queryByText('Ad hoc')).not.toBeInTheDocument();
    } finally {
      mockAutoflows.splice(0, mockAutoflows.length);
      mockRuns.runs.splice(0, mockRuns.runs.length);
    }
  });

  it('opens the schedule visualization modal from the schedules tab', async () => {
    mockSchedules.splice(
      0,
      mockSchedules.length,
      {
        _id: 'schedule-1',
        name: 'LifeOS Improve',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/LifeOS',
        timeout: 28,
        retries: 1,
        cronExpression: '30 9 * * *',
        enabled: true,
        nextRunTime: '2026-04-21T10:30:00.000Z',
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
      {
        _id: 'schedule-2',
        name: 'ServerMon Audit',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 20,
        retries: 1,
        cronExpression: '0 13 * * *',
        enabled: true,
        nextRunTime: '2026-04-21T13:00:00.000Z',
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      }
    );

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Visualize Schedule/i }));
      });

      expect(
        screen.getByRole('dialog', {
          name: /Visualize schedule pressure and overall split before agents step on each other/i,
        })
      ).toBeInTheDocument();
      expect(screen.getByText('Schedule Visualization')).toBeInTheDocument();
    } finally {
      mockSchedules.splice(0, mockSchedules.length);
    }
  });

  it('opens a profile-scoped schedule visualization from the settings tab', async () => {
    mockProfiles.splice(1, 0, {
      _id: 'profile-2',
      name: 'Claude Code',
      slug: 'claude-code',
      agentType: 'claude-code',
      invocationTemplate: 'claude "$PROMPT"',
      defaultTimeout: 25,
      maxTimeout: 90,
      shell: '/bin/bash',
      requiresTTY: false,
      env: {},
      enabled: true,
      locked: false,
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:00:00.000Z',
    });
    mockSchedules.splice(
      0,
      mockSchedules.length,
      {
        _id: 'schedule-1',
        name: 'Codex Audit',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 28,
        retries: 1,
        cronExpression: '30 9 * * *',
        enabled: true,
        nextRunTime: '2026-04-21T10:30:00.000Z',
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
      {
        _id: 'schedule-2',
        name: 'Claude Review',
        promptId: 'prompt-1',
        agentProfileId: 'profile-2',
        workingDirectory: '/root/repos/OtherRepo',
        timeout: 20,
        retries: 1,
        cronExpression: '0 13 * * *',
        enabled: true,
        nextRunTime: '2026-04-21T13:00:00.000Z',
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      }
    );

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
      });

      await act(async () => {
        fireEvent.click(screen.getAllByRole('button', { name: /Visualize Schedules/i })[0]!);
      });

      expect(
        screen.getByRole('dialog', {
          name: /Visualize Codex schedule pressure before runs step on each other/i,
        })
      ).toBeInTheDocument();
      expect(screen.getByText(/Profile scope:/i)).toBeInTheDocument();
      expect(screen.getByText('Codex Audit')).toBeInTheDocument();
      expect(screen.queryByText('Claude Review')).not.toBeInTheDocument();
    } finally {
      mockProfiles.splice(1, 1);
      mockSchedules.splice(0, mockSchedules.length);
    }
  });

  it('shows the enabled schedule run rate on profile cards', async () => {
    mockSchedules.splice(
      0,
      mockSchedules.length,
      {
        _id: 'schedule-1',
        name: 'Morning Audit',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 28,
        retries: 1,
        cronExpression: '30 9 * * *',
        enabled: true,
        nextRunTime: '2026-04-21T10:30:00.000Z',
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
      {
        _id: 'schedule-2',
        name: 'Evening Audit',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 20,
        retries: 1,
        cronExpression: '0 18 * * *',
        enabled: true,
        nextRunTime: '2026-04-21T18:00:00.000Z',
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      },
      {
        _id: 'schedule-3',
        name: 'Paused Audit',
        promptId: 'prompt-1',
        agentProfileId: 'profile-1',
        workingDirectory: '/root/repos/ServerMon',
        timeout: 20,
        retries: 1,
        cronExpression: '0 22 * * *',
        enabled: false,
        createdAt: '2026-04-21T00:00:00.000Z',
        updatedAt: '2026-04-21T00:00:00.000Z',
      }
    );

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Settings/i }));
      });

      expect(screen.getByText('2 runs/day')).toBeInTheDocument();
    } finally {
      mockSchedules.splice(0, mockSchedules.length);
    }
  });

  it('shows schedule retries in the create schedule studio with a default of 1', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /^Create Schedule$/i })[0]!);
    });

    expect(screen.getByLabelText('Retries')).toHaveValue(1);
    expect(screen.getByText('1 retry allowed after a failed scheduled run.')).toBeInTheDocument();
  });

  it('does not duplicate editable schedule values in a read-only summary strip', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /^Create Schedule$/i })[0]!);
    });

    expect(screen.queryByText('Choose a saved prompt')).not.toBeInTheDocument();
    expect(screen.queryByText('Choose an agent profile')).not.toBeInTheDocument();
  });

  it('keeps schedule runtime fields on a responsive grid', async () => {
    await act(async () => {
      render(<AIRunnerPage />);
    });

    await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
    });

    await act(async () => {
      fireEvent.click(screen.getAllByRole('button', { name: /^Create Schedule$/i })[0]!);
    });

    const runtimeFields = screen.getByTestId('schedule-runtime-fields');

    expect(runtimeFields).toHaveClass('grid-cols-1');
    expect(runtimeFields).toHaveClass('lg:grid-cols-2');
    expect(runtimeFields.className).not.toContain('xl:grid-cols-[');
    expect(runtimeFields.className).not.toContain('md:grid-cols-[180px_1fr_140px_140px]');
  });

  it('allows duplicating a schedule with a "Copy" name suffix', async () => {
    mockSchedules.splice(0, mockSchedules.length, {
      _id: 'schedule-1',
      name: 'Original Schedule',
      promptId: 'prompt-1',
      agentProfileId: 'profile-1',
      workingDirectory: '/root/repos/ServerMon',
      timeout: 30,
      retries: 1,
      cronExpression: '0 0 * * *',
      enabled: true,
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:00:00.000Z',
    });

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
      });

      expect(screen.getByText('Original Schedule')).toBeInTheDocument();

      const duplicateButton = screen.getByTitle('Duplicate Schedule');

      const fetchMock = vi.mocked(global.fetch);

      await act(async () => {
        fireEvent.click(duplicateButton);
      });

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/modules/ai-runner/schedules',
        expect.objectContaining({
          method: 'POST',
          body: expect.stringContaining('"name":"Original Schedule Copy"'),
        })
      );

      expect(fetchMock).toHaveBeenCalledWith(
        '/api/modules/ai-runner/schedules',
        expect.objectContaining({
          body: expect.stringContaining('"enabled":false'),
        })
      );

      await waitFor(() =>
        expect(mockToast).toHaveBeenCalledWith(
          expect.objectContaining({
            title: 'Schedule duplicated',
          })
        )
      );
    } finally {
      mockSchedules.splice(0, mockSchedules.length);
    }
  });

  it('bulk edits schedule cron, timeout, and retries from the schedules tab', async () => {
    const fetchMock = vi.mocked(global.fetch);
    mockWorkspaces.splice(0, mockWorkspaces.length, {
      _id: 'workspace-1',
      name: 'ServerMon repo',
      path: '/root/repos/ServerMon',
      blocking: true,
      isGitRepo: false,
      gitWorktreesEnabled: false,
      enabled: true,
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:00:00.000Z',
    });
    mockSchedules.splice(0, mockSchedules.length, {
      _id: 'schedule-1',
      name: 'Morning Schedule',
      promptId: 'prompt-1',
      agentProfileId: 'profile-1',
      workspaceId: 'workspace-1',
      workingDirectory: '/root/repos/ServerMon',
      timeout: 30,
      retries: 1,
      cronExpression: '0 9 * * *',
      enabled: true,
      nextRunTime: '2026-04-28T09:00:00.000Z',
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:00:00.000Z',
    });

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Multi Schedule Editor/i }));
      });

      const editor = screen.getByRole('dialog', { name: /Multi Schedule Editor/i });
      expect(editor).toBeInTheDocument();
      expect(within(editor).getByText('Workspace')).toBeInTheDocument();
      expect(within(editor).getByText('ServerMon repo')).toBeInTheDocument();
      expect(within(editor).getByText('/root/repos/ServerMon')).toBeInTheDocument();

      await act(async () => {
        fireEvent.change(screen.getByLabelText('Morning Schedule cron expression'), {
          target: { value: '15 9 * * *' },
        });
        fireEvent.change(screen.getByLabelText('Morning Schedule timeout'), {
          target: { value: '45' },
        });
        fireEvent.change(screen.getByLabelText('Morning Schedule retries'), {
          target: { value: '2' },
        });
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Save changes/i }));
      });

      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          '/api/modules/ai-runner/schedules/bulk-update',
          expect.objectContaining({
            method: 'POST',
            body: JSON.stringify({
              updates: [
                {
                  id: 'schedule-1',
                  cronExpression: '15 9 * * *',
                  timeout: 45,
                  retries: 2,
                },
              ],
            }),
          })
        )
      );
    } finally {
      mockSchedules.splice(0, mockSchedules.length);
      mockWorkspaces.splice(0, mockWorkspaces.length);
    }
  });

  it('imports CSV schedule edits by name into the multi schedule editor', async () => {
    mockSchedules.splice(0, mockSchedules.length, {
      _id: 'schedule-1',
      name: 'Nightly cleanup',
      promptId: 'prompt-1',
      agentProfileId: 'profile-1',
      workingDirectory: '/root/repos/ServerMon',
      timeout: 30,
      retries: 1,
      cronExpression: '0 1 * * *',
      enabled: true,
      nextRunTime: '2026-04-29T01:00:00.000Z',
      createdAt: '2026-04-21T00:00:00.000Z',
      updatedAt: '2026-04-21T00:00:00.000Z',
    });

    try {
      await act(async () => {
        render(<AIRunnerPage />);
      });

      await waitFor(() => expect(screen.getByText('AI Agent Runner')).toBeInTheDocument());

      await act(async () => {
        fireEvent.click(screen.getByRole('tab', { name: /Schedules/i }));
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Multi Schedule Editor/i }));
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Import CSV/i }));
      });

      await act(async () => {
        fireEvent.change(screen.getByLabelText('CSV schedule updates'), {
          target: {
            value: 'name,cronExpression,timeout,retries\nNightly cleanup,0 2 * * *,45,0',
          },
        });
      });

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Apply CSV/i }));
      });

      expect(screen.getByLabelText('Nightly cleanup cron expression')).toHaveValue('0 2 * * *');
      expect(screen.getByLabelText('Nightly cleanup timeout')).toHaveValue(45);
      expect(screen.getByLabelText('Nightly cleanup retries')).toHaveValue(0);
    } finally {
      mockSchedules.splice(0, mockSchedules.length);
    }
  });
});
