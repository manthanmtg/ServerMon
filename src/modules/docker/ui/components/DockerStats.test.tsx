import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DockerStats, matchesState } from './DockerStats';

describe('DockerStats', () => {
  it('groups stopped states without hiding transient states from All', () => {
    for (const state of ['dead', 'created', 'exited', 'stopped'])
      expect(matchesState(state, 'Stopped')).toBe(true);
    expect(matchesState('restarting', 'All')).toBe(true);
    expect(matchesState('paused', 'Stopped')).toBe(false);
  });
  it('announces the selected state and switches filters', () => {
    const onChange = vi.fn();
    render(<DockerStats containers={[]} active="Running" onChange={onChange} />);
    expect(screen.getByRole('button', { name: 'Running 0' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Paused 0' }));
    expect(onChange).toHaveBeenCalledWith('Paused');
  });
});
