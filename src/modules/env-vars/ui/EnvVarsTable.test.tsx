import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { EnvVarRecord } from '../types';
import { EnvVarsTable } from './EnvVarsTable';

const sampleRows: EnvVarRecord[] = [
  {
    key: 'API_SECRET_TOKEN',
    value: 'super-secret-value',
    scope: 'user',
    source: '/home/test/.zshenv',
    writable: true,
    sensitive: true,
    inCurrentSession: false,
  },
  {
    key: 'PATH',
    value: '/usr/local/bin:/usr/bin:/bin',
    scope: 'session',
    source: 'env command',
    writable: false,
    sensitive: false,
    inCurrentSession: true,
  },
];

describe('EnvVarsTable', () => {
  it('uses a single-DOM responsive mobile card layout without horizontal overflow', () => {
    render(
      <EnvVarsTable
        rows={sampleRows}
        canDelete={true}
        revealed={new Set()}
        onToggleReveal={vi.fn()}
        onDelete={vi.fn()}
      />
    );

    const table = screen.getByRole('table', { name: /environment variables/i });
    expect(table).toHaveClass('max-md:block');
    expect(table.parentElement).toHaveClass('md:overflow-x-auto');
    expect(table.parentElement).not.toHaveClass('overflow-x-auto');

    const rows = table.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveClass('max-md:grid');

    const valueEl = screen.getByText('/usr/local/bin:/usr/bin:/bin');
    expect(valueEl).toHaveClass('max-md:whitespace-normal', 'max-md:break-all');
  });

  it('triggers reveal and delete callbacks with accessible 44px mobile touch targets', () => {
    const onToggleReveal = vi.fn();
    const onDelete = vi.fn();

    render(
      <EnvVarsTable
        rows={sampleRows}
        canDelete={true}
        revealed={new Set()}
        onToggleReveal={onToggleReveal}
        onDelete={onDelete}
      />
    );

    const revealBtn = screen.getByRole('button', { name: 'Reveal API_SECRET_TOKEN' });
    const deleteBtn = screen.getByRole('button', { name: 'Delete API_SECRET_TOKEN' });
    expect(revealBtn).toHaveClass('min-h-11', 'min-w-11');
    expect(deleteBtn).toHaveClass('min-h-11', 'min-w-11');
    expect(revealBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    expect(deleteBtn.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(revealBtn);
    expect(onToggleReveal).toHaveBeenCalledWith('API_SECRET_TOKEN');

    fireEvent.click(deleteBtn);
    expect(onDelete).toHaveBeenCalledWith(sampleRows[0]);
  });

  it('hides the empty action cell on mobile when a row has no actions', () => {
    render(
      <EnvVarsTable
        rows={[sampleRows[1]]}
        canDelete={false}
        revealed={new Set()}
        onToggleReveal={vi.fn()}
      />
    );

    const row = screen
      .getByRole('table', { name: /environment variables/i })
      .querySelector('tbody tr');
    const cells = row?.querySelectorAll('td');
    expect(cells?.[0]).toHaveClass('max-md:col-span-full');
    expect(cells?.[4]).toHaveClass('max-md:hidden');
  });

  it('renders an empty state when no variables are present', () => {
    render(
      <EnvVarsTable rows={[]} canDelete={false} revealed={new Set()} onToggleReveal={vi.fn()} />
    );

    expect(screen.getByText('No variables found.')).toBeInTheDocument();
  });
});
