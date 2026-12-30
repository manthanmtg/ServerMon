import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CronFormModal } from './CronFormModal';

describe('CronFormModal', () => {
  it('exposes accessible dialog semantics, hides backdrop, and closes on Escape', () => {
    const onClose = vi.fn();
    const { container } = render(
      <CronFormModal mode="create" onClose={onClose} onSubmit={vi.fn()} />
    );

    const dialog = screen.getByRole('dialog', { name: 'Create Cron Job' });
    expect(dialog).toHaveAttribute('aria-modal', 'true');

    const backdrop = container.querySelector('.backdrop-blur-sm');
    expect(backdrop).toHaveAttribute('aria-hidden', 'true');

    const closeButton = screen.getByRole('button', { name: 'Close create job dialog' });
    expect(closeButton).toHaveClass('focus-visible:ring-2');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('marks decorative icons as hidden from assistive tech and labels edit close button', () => {
    const onClose = vi.fn();
    const { container } = render(
      <CronFormModal mode="edit" onClose={onClose} onSubmit={vi.fn()} />
    );

    expect(screen.getByRole('dialog', { name: 'Edit Cron Job' })).toBeInTheDocument();

    const closeButton = screen.getByRole('button', { name: 'Close edit job dialog' });
    expect(closeButton.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');

    const terminalIcon = container.querySelector('form svg.lucide-terminal');
    expect(terminalIcon).toHaveAttribute('aria-hidden', 'true');

    fireEvent.click(closeButton);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
