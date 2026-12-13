import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import React from 'react';
import { Tooltip } from './tooltip';

describe('Tooltip', () => {
  it('shows tooltip content on hover and hides on mouse leave', () => {
    render(
      <Tooltip content="Disabled because agent is installed">
        <span>Hub Setup</span>
      </Tooltip>
    );

    expect(screen.queryByRole('tooltip')).toBeNull();

    const triggerWrapper = screen.getByText('Hub Setup').parentElement!;
    fireEvent.mouseEnter(triggerWrapper);

    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toBe('Disabled because agent is installed');

    fireEvent.mouseLeave(triggerWrapper);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('does not render tooltip when disabled', () => {
    render(
      <Tooltip content="Hidden tooltip" disabled>
        <span>Hub Setup</span>
      </Tooltip>
    );

    const triggerWrapper = screen.getByText('Hub Setup').parentElement!;
    fireEvent.mouseEnter(triggerWrapper);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
