import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EndpointTemplate } from '../../types';
import { TemplateGallery } from './TemplateGallery';

const templates: EndpointTemplate[] = [
  {
    id: 'cpu-check',
    name: 'CPU Check',
    description: 'Inspect host CPU load',
    icon: 'activity',
    category: 'monitoring',
    method: 'GET',
    endpointType: 'script',
    tags: [],
  },
  {
    id: 'audit-log',
    name: 'Audit Log',
    description: 'Inspect recent security events',
    icon: 'shield',
    category: 'security',
    method: 'POST',
    endpointType: 'webhook',
    tags: [],
  },
  {
    id: 'deploy-hook',
    name: 'Deploy Hook',
    description: 'Trigger a deployment workflow',
    icon: 'wrench',
    category: 'devops',
    method: 'POST',
    endpointType: 'logic',
    tags: [],
  },
  {
    id: 'slack-sync',
    name: 'Slack Sync',
    description: 'Forward alerts to Slack',
    icon: 'plug',
    category: 'integrations',
    method: 'POST',
    endpointType: 'webhook',
    tags: [],
  },
  {
    id: 'db-stats',
    name: 'DB Stats',
    description: 'Return database row counts',
    icon: 'database',
    category: 'data',
    method: 'GET',
    endpointType: 'script',
    tags: [],
  },
  {
    id: 'dns-check',
    name: 'DNS Check',
    description: 'Verify DNS resolution',
    icon: 'globe',
    category: 'networking',
    method: 'GET',
    endpointType: 'script',
    tags: [],
  },
];

describe('TemplateGallery', () => {
  it('uses semantic category tokens, tabular count readout, and anchored mobile filter toggle', () => {
    const { container } = render(
      <TemplateGallery templates={templates} onClose={vi.fn()} onCreateFromTemplate={vi.fn()} />
    );

    expect(screen.getByText('6 of 6 boilerplates')).toHaveClass('tabular-nums');
    expect(screen.getByRole('button', { name: 'Toggle template filters' })).toHaveClass(
      'relative',
      'focus-visible:ring-2'
    );

    const card = screen.getByRole('button', { name: /CPU Check/i });
    expect(card).toHaveClass('focus-visible:ring-2');

    expect(container.innerHTML).toContain('text-success');
    expect(container.innerHTML).toContain('text-destructive');
    expect(container.innerHTML).toContain('text-warning');
    expect(container.innerHTML).toContain('text-primary');
    expect(container.innerHTML).toContain('text-accent-foreground');
    expect(container.innerHTML).toContain('text-secondary-foreground');
    expect(container.innerHTML).not.toMatch(
      /text-(emerald|rose|amber|violet|sky|orange)-400|shadow-black\/5/
    );
  });
});
