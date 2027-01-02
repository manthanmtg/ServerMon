import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MemoryStatusSummary } from './MemoryStatusSummary';

describe('MemoryStatusSummary', () => {
  it('does not report a healthy system when pressure is unavailable', () => {
    render(
      <MemoryStatusSummary isHighPressure={false} memoryPressure={undefined} statCards={[]} />
    );

    expect(screen.getByText('Pressure unavailable')).toBeDefined();
    expect(screen.queryByText('System Healthy')).toBeNull();
  });
});
