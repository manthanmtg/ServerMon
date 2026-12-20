import { describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { TemplateCard } from './TemplateCard';
import type { TemplateListItem } from '../../types';

const baseTemplate: TemplateListItem = {
  id: 'uptime-kuma',
  name: 'Uptime Kuma',
  description: 'Self-hosted monitoring tool with status pages.',
  category: 'monitoring',
  icon: 'HeartPulse',
  tags: ['monitoring', 'status'],
  version: '1.23.0',
  installMethods: [
    {
      id: 'docker',
      label: 'Docker Compose',
      executionMethod: 'docker-compose',
      recommended: true,
    },
    {
      id: 'script',
      label: 'Install Script',
      executionMethod: 'script',
    },
  ],
};

describe('TemplateCard', () => {
  it('renders as an accessible button with template metadata', () => {
    const onClick = vi.fn();
    render(<TemplateCard template={baseTemplate} onClick={onClick} />);

    const button = screen.getByRole('button', { name: /Uptime Kuma/i });
    expect(button).toHaveAttribute('type', 'button');
    expect(button).toHaveClass('focus-visible:ring-2');
    expect(screen.getByText('Monitoring')).toBeInTheDocument();
    expect(screen.getByText('Docker Compose')).toBeInTheDocument();
    expect(screen.getByText('+1 more method')).toBeInTheDocument();

    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick).toHaveBeenCalledWith(baseTemplate);
  });

  it('pluralizes additional install methods and safely ignores unknown icon names', () => {
    const template: TemplateListItem = {
      ...baseTemplate,
      icon: 'toString',
      category: 'cli-tool',
      installMethods: [
        ...baseTemplate.installMethods,
        { id: 'pkg', label: 'Package', executionMethod: 'package-manager' },
      ],
    };

    render(<TemplateCard template={template} onClick={vi.fn()} />);

    expect(screen.getByRole('button', { name: /Uptime Kuma/i })).toBeInTheDocument();
    expect(screen.getByText('CLI Tool')).toBeInTheDocument();
    expect(screen.getByText('+2 more methods')).toBeInTheDocument();
  });
});
